# MemOS Desktop Architecture & Read-Only Design (`DESIGN.md`)

## 1. Strict Read-Only SQLite Boundary & Opt-In MCP Writer

MemOS Desktop opens the SQLite store **strictly read-only** from Rust (`src/core/db.rs`):

1. **Driver flags**: Every connection opens with `OpenFlags::SQLITE_OPEN_READ_ONLY` (`src/core/db.rs`).
2. **Engine guard**: Immediately after opening, the connection executes `PRAGMA query_only = ON;` and `PRAGMA busy_timeout = 5000;` so concurrent WAL writers (`memos` CLI or MCP server) never cause spurious `SQLITE_BUSY` failures while the desktop client reads consistent snapshots.
3. **Two deliberate write paths, both explicit**: Every existing store is opened read-only for browsing. The only DDL in the crate lives in (a) `core/store_init.rs`, reachable solely from **Create memory store** against a path that does not yet hold a store, and (b) `core/store_optimize.rs`, reachable solely from **Optimize store** in Settings, which only adds missing `CREATE INDEX IF NOT EXISTS` entries (recency, provenance and other read-path indexes) and never touches rows or tables. Both refuse symlinks and non-store files, and store creation re-checks the opened file before writing. There is still no `INSERT`, `UPDATE`, `DELETE`, or `DROP` path in Rust. Harness detection (`src/core/harness/`) also inspects config files read-only (`applied = false` on `InstallPlan`).

When users opt into **Write mode (MCP)** in Settings (disabled by default), writes never touch SQLite directly from Rust. First, `SchemaInfo::check_writer_preflight` (`src/core/db.rs`) verifies the store contains required write columns/tables (`nodes.metadata`, `nodes.valid_from/valid_to`, `edges.metadata`, `edges.valid_from/valid_to`, `node_tags`, `contradictions`). Older stores keep write mode disabled and show a human migration banner without exposing raw SQLite errors. On compatible stores, `WriteBridge` (`src/core/write_bridge.rs`) lazily spawns one persistent MCP child process (auto-discovering `memos` on `PATH`, then a sibling/repo `dist/cli.js mcp`, falling back to `npx -y @mem-os/sdk mcp`; users can switch via **Use local CLI** in Settings) with `MEMOS_DB_PATH` and `MEMOS_MCP_TOOLS=all`, discovers capabilities via `server/discover` and sends the per-request `2026-07-28` `_meta` envelope (`io.modelcontextprotocol/protocolVersion`, `clientInfo`, `clientCapabilities` — no handshake; falling back to legacy `initialize` `2025-11-25` only on `-32022`/`-32601`/invalid-envelope responses), gates specialized tools (`memos_review`, `memos_ingest`, `memos_audit_answer`, `memos_explain_recall`) against the returned tool list so older `24`-tool writers surface an actionable capability card instead of raw `-32602` RPC errors, enforces a `10 s` call timeout (`60 s` for `memos_ingest`) and `CREATE_NO_WINDOW` on Windows, and cleans up the subprocess on `Drop` or mode disable:

- **Create**: stage a session-only draft in Review. Only approval sends `memos_store` (content, type, pool, tags, namespace, context).
- **Edit**: `memos_store` followed by `memos_supersede` against the previous memory ID so history and provenance stay intact.
- **Forget**: confirmation modal + `memos_forget`.
- **Review queue**: lists pending candidates directly from SQLite in read-only mode (`ReadOnlyStore::load_pending_review`, no writer process), switches to `memos_review` (`action: "list"`) when write mode is active, and gates **Approve** / **Reject** mutations on write mode (`action: "approve"` / `"reject"`). The review nav badge is fed by the same query so it agrees with the queue.
- **Ingest files or folder**: modal UI over `memos_ingest` (`60 s` timeout, native folder picker via GPUI `prompt_for_paths`, presets, extensions, chunk size, recursive flag) with zero Rust document parsing.
- Errors map SQLite/MCP codes into short, actionable messages inside a non-blocking header banner showing the failing command, **Retry**, and **Settings** so reading and browsing remain uninterrupted.

## 2. Why MemOS Desktop Queries SQLite Directly (And Bridges Writes Only When Enabled)

Rather than embedding an Electron shell, WebView, or unconditionally spawning Node for reads:

- **Cold start under 400 ms**: Native binary startup avoids V8 isolate initialization, TypeScript module resolution, and IPC handshakes.
- **Predictable memory footprint (< 200 MB at 50k nodes)**: Direct `rusqlite` queries project only light list-row fields (`substr(coalesce(summary, content), 1, 220)` in SQL) and intern repeated namespaces, types, sources, harnesses, provenance tiers, and tags into `gpui::SharedString` handles. The list fetches an initial `LIST_PAGE_SIZE` (500) page and appends `LIST_NEXT_PAGE_SIZE` (250) pages cleanly via SQL keyset pagination on `(sort_value, id)` as the user scrolls or navigates near the bottom; graph snapshots scan up to 50k matching rows so cluster counts stay accurate. Full `content`, `metadata`, linked `edges`, and `contradictions` are fetched lazily only for the actively selected node.
- **Self-contained distribution**: `rusqlite` uses the `bundled` feature (`libsqlite3-sys`), eliminating runtime Node or system SQLite version mismatches while matching MemOS's exact FTS5 (`porter unicode61`) tokenizer behavior directly in SQL.
- **Background work.** List queries, detail reads, graph snapshots and layout run on GPUI's background executor. Each completion checks its request generation before updating the view. Ignoring an obsolete result does not interrupt a SQLite statement already running.
- **Search as you type.** In List, two or more characters use a 55 ms delay on FTS5 stores and stores with at most 2,000 rows. One character, large substring scans, unknown stores and Graph use 120 ms. Clearing, applying a scope and submitting bypass the timer. The latency panel measures from the end of the timer until the current result reaches the app.
- **Read-only connection pool.** `core/store_cache.rs` keeps up to three idle connections. Workers release the mutex for queries and check the schema cookie on checkout. The pool discards failed connections and invalidates handles on path changes or explicit invalidation. The three-connection limit applies to the idle cache. Active jobs may open more. Each store requests a 4, 8 or 16 MiB SQLite page cache based on file size.

### Large lists and diagnostics

The plain recency path can stream rows from `idx_nodes_recency_sort` without a ranked join or second sort. The cursor keeps the exact timestamp or floating-point sort value together with the ID. The upper bound `v <= ? AND (v < ? OR id < ?)` lets SQLite seek to the sort value and then break ties. The two value parameters are equal. Other sorts and filters keep their own selection and projection logic. For the performance regression test, use SQLite's full-scan step counter instead of comparing the text of a query plan.

`MemoryListView::append_window` retains 5,000 items. It compensates for actual evictions after deduplication, including the scroll offset, pending keyboard target and hover index. Appending at the limit would otherwise leave the viewport close enough to the end to trigger another load. **Back to first** reissues the active filter and sort.

The Performance panel stores 24 samples per operation in the window. Only elapsed time and a fixed error category enter the history. Across all four operations, the panel holds at most 96 samples. **Copy timings** builds `memos.desktop-performance.v1` from these summaries, startup marks, search capability and build/platform constants. Rendering performs no database query. See the [debugging guide](docs/DEBUGGING.md) for reproduction steps.

## 3. Forward/Backward Schema Introspection

Because user databases may come from older or newer MemOS CLI releases, `ReadOnlyStore::open` never hardcodes optional columns or auxiliary tables:

- `SchemaInfo::introspect` queries `sqlite_master` and `PRAGMA table_info(...)` for every table/view.
- Missing auxiliary tables (`edges`, `node_tags`, `embeddings`, `contradictions`, `procedural_lessons`, `recall_traces`, `tamper_log`, `entity_index`, `nodes_fts`) degrade cleanly to empty facets/edges and SQL `LIKE` fallback when `nodes_fts` is absent.
- Optional `nodes` columns (`summary`, `importance`, `confidence`, `evidence_count`, `provenance`, `trust_score`, `quarantined`, `valid_from`, `valid_to`, `expires_at`, `metadata`, etc.) are dynamically projected with safe SQL defaults whenever absent.

### Recall Lab and inspector refreshes

Recall Lab uses the SDK's `contradictions.status` when available, then the
older `resolved` flag. Missing endpoints disable conflict labels, not recall.
The query collects both active endpoints once rather than scanning the
unindexed endpoint for each candidate.

The prompt exporter and baseline share one slot order. The baseline keeps
only IDs, short previews and estimated token use in the open dialog. Editing
the query invalidates pending work and clears the copy target; closing the
dialog also drops the baseline. Comparisons do not write to the store.

The inspector holds prepared text only for the selected ID. Refreshes compare
the source fields independently, so updating an edge or an access count does
not parse Markdown or JSON again. Changing search terms still rebuilds the
highlighted body.

## 4. Sensitive Data Isolation

Memory text and search queries are treated as sensitive user data:

- `tracing` logs emit only structured counts, durations, table names, schema column counts, and IDs.
- Database and UI errors are sanitized before rendering or logging.
- Both Sentry's `before_send` hook and local crash report writers (`src/telemetry.rs`) pass all strings, frames, breadcrumbs, tags, and `extra` payloads through `scrub_sentry_event` / `scrub_text` to redact active queries, inspected memory samples, filesystem paths, OS usernames, and hostnames.

## 5. Startup Timeline & Performance Design

- **Phase instrumentation (`src/telemetry.rs`, `--startup-report <path>`)**: records monotonic spans for `process_start`, `settings`, `telemetry_init`, `gpui_app_init`, `window_open`, `first_render`, `first_frame`, `db_open`, `overview`, and `first_list_page`, emitting one non-sensitive `tracing` line per phase plus optional JSON export.
- **Measured Windows release timings (0.1.0 gate, 2026-11-16)**: `49.87 ms` 10k DB open + overview + 500-row page; `5.40 ms` p50 / `10.89 ms` warm p95 / `9.59 ms` cold-cache p95 10k FTS5 search; `29.28 ms` query + `23.76 ms` layout for 1,941-node Namespace graph; release GUI binary `memos-desktop.exe` `18.86 MB` (`19,780,096 B`); standalone `memos.exe` CLI binary `2.69 MB` (`2,816,000 B`). The preview idle pass measured `147–163 ms` first frame; treat idle and busy-host numbers as a range, not a single promise. The full table lives in `README.md`.
- **50k re-measurement (2026-11-20, release build, maximized window)**: `98.4 MB` working set / `88.7 MB` private at 50k nodes with 750 paginated rows. The older `32.14 MB` figure came from the headless smoke harness, which never creates a GPUI window, so it is not a GUI RSS measurement. At 50k the startup phases are `476 ms` GPUI app init (framework, not app code), `26 ms` DB open, `272 ms` overview, `256 ms` first list page, `~615 ms` first frame, `~1.2 s` until the first page is on screen. Idle cost with the window open is about `0.5 s` of CPU per `12 s` (~4% of one core); the `1.5 s` change-detection poll and GPUI's cursor/wake loop are the suspected contributors, and the poll now backs off to `8 s` while the window is inactive.
- **List indexing (2026-11-20)**: the schema now carries `idx_nodes_recency_sort` on `(COALESCE(updated_at, created_at, 0) DESC, id DESC)`, matching the list's `ORDER BY` exactly, plus `idx_nodes_provenance` for the facet scan. On a 10k store the 501-row recency page drops from `6.7 ms` (full scan + temp B-tree) to `0.14 ms` (covering index), with the same result set. Existing stores receive these indexes the next time the SDK writer (CLI or MCP) opens them; stores created from the desktop include them from the start.
- **Two-phase startup (2026-11-20)**: the first paint loads only the node count, contradiction ids and the first page (`load_list_fast_meta`), painting the list before the facet `GROUP BY`s, table counts and health run. At 50k that puts a readable list on screen at `93–96 ms` instead of `180–194 ms`, while the full overview and health settle in phase two (`~257 ms`) without blocking the list.

## 6. Visual Surface & Icon System (`src/ui/views/mod.rs`)

`TextScale` multiplies reading tokens and their line boxes by 1.0 or 1.2,
rounded to logical pixels by `ThemePalette::reading` in `kit.rs`. The list
scales the 48/64 px density heights with the same factor. Controls stay at
their normal size. Changes are instantaneous, including under reduced motion.
The sidebar shows the next first-run task, then retains the existing keyboard
hints. Namespace-only custom views form Projects; the normal view pack path
handles their budgets. Row actions live in the inspector to avoid two menus
with diverging permissions.

Graph layout computes the sorted legend types and six ambient label indices
once per snapshot. Theme colors, hover and camera position remain live.
Scan limits use one extra row to distinguish an exact fit from truncation.
Similar memories is an explicit background read using matching model and
dimension, scoped to the current namespace. It never starts an embedder.

- **Warm obsidian palette**: Dark mode uses `#0B0908` sunken, `#12100E` app canvas, `#1A1714` panel, `#221E1A` elevated, `#28231F` floating, `#2E2823` hairlines, `#241F1A` subtle dividers, `#E8E1D5` primary text, `#C9C0B2` secondary, `#A79D8F` muted, and `#C97B4A` burnt copper accent so dark and light modes feel like one product.
- **Hierarchy and density.** The sidebar's health card pairs a numeric score with a 3 px meter. Its count follows the report's actionable categories, including a pending review group. The namespace section pages through four store-wide counts at a time. The list header shows the active search or view and how many rows match. The footer exposes the session, search mode at wide widths and Performance. Comfortable and Compact rows use 64 and 48 logical pixels before text scaling.
- **Warm surface & motion**: Dark uses `#12100E` / `#1A1714` / `#221E1A` / `#2E2823` / `#E8E1D5` / `#C97B4A`; light splits structural `#D8D1C6` from subtle `#EDE8DF`. Graph type colors are low-chroma warm hues (max saturation ~0.41), not D3 defaults. List-row hover eases over `120 ms`, the page title fades over `180 ms`, and `with_animation` follows GPUI's reduce-motion flag (`--no-fun` / OS preference).
- **Warm glass, not glassmorphism**: Windows requests GPUI's `MicaBackdrop`; the palette, filter/sort/overflow popovers, and Settings/Health/Tools/Composer/Ingest/Context/Dream Diff dialogs use `glass_floating`/`glass_panel` alpha sheets (0.97/0.98), a `1 px` top highlight, 16 px radii, a warm scrim, and `shadow_lg`. Memory rows, the graph, and the detail body stay opaque to protect contrast. There is no per-element backdrop blur in GPUI 1.29; the effect is layered quads, not a sampled background.
- **Shared kit (`src/ui/views/kit.rs`)**: new and reworked surfaces use one set of controls on a 4 px spacing scale (4/8/12/16/20/24) and an 11/12/13/14/20 px type scale: 28 px buttons (primary at most once per dialog, secondary bordered, subtle borderless, danger text-colored and never filled), a disabled button that states why in its accessible label, a segmented control, a `ModalShell` (title, optional subtitle, scrolling body, footer note on the left, actions secondary-then-primary on the right, scrim click and `Esc` to dismiss), hairline-left notices instead of filled banners, two-line empty states, and text state markers with a reinforcing dot so color is never the only signal.
- **Rows carry one marker**: list rows show at most one state word (Quarantined > Needs approval > Conflict > Outdated > Expiring > Low trust > Pinned; an approval hold is amber, a write-gate quarantine red) next to a tabular age column, so a busy store does not become a wall of badges.
- **Single icon family**: `UiIcon` resolves `Segoe Fluent Icons` (falling back to `Segoe MDL2 Assets`) on Windows via `Window::text_system().all_font_names()`, with safe Unicode symbol fallbacks on macOS, Linux, and headless runs.
- **Graph legibility**: Ambient node labels appear only for the top-10 by importance plus selected/hovered nodes, hidden below `GRAPH_AMBIENT_LABEL_MIN_ZOOM` (`0.40`) zoom with priority collision culling, viewport bounds clamping, and `1 px` text halos; ambient edges render at `35%` alpha (`70%` when highlighted or contradictory) and selected nodes use a soft radial halo behind a crisp `2 px` copper ring.

## 7. First-Run Onboarding & Atomic Settings (`src/ui/views/onboarding.rs`, `src/core/settings.rs`)

- **Trigger & geometry**: launches when `settings.onboarding_completed` is `false` inside a single `1100×720` (min `900×600`) GPUI window following the active `ThemePalette`.
- **Create in place**: when the candidate path holds no store, **Create memory store** runs `core/store_init::create_store` on the background executor (canonical schema, WAL, all indexes and FTS triggers) and then probes the new file, so a clean machine never needs Node, npx, or a terminal to get started.
- **Non-blocking DB validation**: path probing (including native `Browse…` dialogs via `rfd`) executes on GPUI's background executor using a cancel-safe generation counter and verifies both SQLite readability (`SQLITE_OPEN_READ_ONLY`, `PRAGMA query_only = ON`) and the presence of a `nodes` table before advancing.
- **Keyboard-first focus**: because GPUI's focused `.on_click(...)` div elements dispatch activation on `Enter`/`Space`, `OnboardingView::on_key_down` handles `Esc` (step back, never quit) and `Tab`/`Shift-Tab` while only advancing on `Enter` when no interactive button holds focus — preventing double-step skips.
- **Atomic persistence**: `settings.json` writes go to a temp file followed by atomic rename inside the platform config dir or `MEMOS_DESKTOP_HOME`.

## 8. Harnesses Discovery & Temporary-Config Launch (`src/core/harness/`)

- **Full `memos connect` parity (`16` targets)**: covers all 15 `memos connect` targets (Claude Code, Codex, Cursor, Windsurf, Cline, OpenCode 2.x default, OpenCode 1.x legacy, Gemini CLI, Hermes Agent, `.dsh`, Kilo, Pi, OpenClaw, Zed, Goose) plus Continue, flagging print-only targets cleanly and keeping `.dsh` scoped to `$DSH_HOME`/`~/.dsh/memos.patch.yml` (or detected `dsh` binary) without touching `cordis.patch.yml`. Probes `opencode --version` so only the installed major (2.x vs 1.x) is marked active.
- **Bounded `< 100 ms` discovery**: fixed config path checks and directory-indexed `PATH` lookups across all 16 adapters use mtime/version caching so repeated modal opens avoid redundant process spawns.
- **Non-mutating launch**: **Connect** passes `MEMOS_DB` and generated temporary MCP configuration arguments/files where supported, keeping external global harness config files untouched (`applied = false`).

## 9. Workbench Workflows (`src/ui/app/`)

New feature surfaces live in child modules of `ui::app` (`pack_ui`, `capture_ui`, `compare_ui`, `search_ui`, `health_ui`, `shortcuts`) so `app.rs` stops growing; their pure logic is in `core::{context_pack, capture, compare, health}` with unit tests.

- **Context packs stay local and faithful.** Items load on the background executor through read-only, schema-introspected SELECTs (`load_context_items_for_filter`, capped at 60 for a view; `load_context_items_by_ids` for pins). `PackDraft` caches formatted entries and character lengths until the source or format changes. Budget and exclusion changes refit whole entries in source order. Manual exclusions use full IDs and take precedence over the oversize fallback. The conflict action uses the overview's flagged IDs, not a guess about which note is right. Preview and copy share one payload. Exclusions last until dismissal; pins last for the session.
- **Capture and compare respect the write boundary.** The opt-in global shortcut forwards only a press event. New notes from either composer go to the in-memory Review queue, not settings or SQLite: the MCP store schema cannot guarantee pending status. Approval uses the configured writer, rejection is local, and failed drafts remain available. Explicit version edits still use supersede. Comparison loads both memories read-only; its Forget buttons render only in write mode and reuse the existing confirmation modal.
- **Snapshots** reuse the read-only export projection and local crash scrubber, then insert only escaped memory text into a script-free HTML document. No metadata, links, tags, IDs or external resources are embedded.
- **Recent searches** are stored next to saved views in `settings.json` (newest first, capped at 8, clearable). Like saved views they never leave the machine and are not part of diagnostics.
