# MemOS Desktop

MemOS Desktop is a native Rust/GPUI app for exploring and managing a local MemOS
store. Direct SQLite access in Rust is strictly read-only (bundled `rusqlite`,
zero Node sidecar for browsing, zero WebView or Electron), and users can
optionally enable **Write mode (MCP)** in Settings to route creates, edits, and
deletes through the MemOS MCP stdio server.

[Source and prerequisites](../apps/desktop-gpui/README.md) |
[Changelog](../apps/desktop-gpui/CHANGELOG.md) |
[Crash help](../apps/desktop-gpui/docs/USER-GUIDE.md#troubleshooting)

## Choose a build

Look for a **desktop-v** tag in [GitHub Releases](https://github.com/Markgatcha/memos/releases?q=desktop-v).
The repository's Latest link can point to the SDK. The `0.0.1` desktop
build on `dev` is a local preview, not an upgrade for `0.1.x` installs.
Use the portable ZIP in a separate folder to test this build.
If a matching asset isn't listed, build from source instead.

| Platform | Asset to look for | First run |
| --- | --- | --- |
| Windows 10/11 x64 | `.msi` or portable `.zip` | Install, or extract the entire ZIP and run `memos-desktop.exe --sample` from it. |
| Apple silicon Mac | `.dmg` | Drag MemOS to Applications. Check signing notes for that build. Intel Macs need a native source build. |
| Ubuntu / Debian amd64 | `.deb` | From the download directory, run `sudo apt install ./<filename>.deb` with the actual filename. |
| Other Linux x86_64 | `.AppImage`, `.rpm` or `.tar.gz` | Make the AppImage executable, or extract the tarball and run `./memos-desktop --sample`. |

Compare the file hash with the **same release's** `SHA256SUMS.txt` using
`Get-FileHash <file> -Algorithm SHA256`, `shasum -a 256 <file>` or
`sha256sum <file>`. Stop on a mismatch. For a local build from the repo root:

```sh
cargo run --release --locked --manifest-path apps/desktop-gpui/Cargo.toml -- --sample
```

## How a read works

1. [Startup](../apps/desktop-gpui/src/main.rs) resolves the file or makes a
   disposable sample. [Prefetch](../apps/desktop-gpui/src/core/startup_prefetch.rs)
   starts the first page while GPUI initializes.
2. [ReadOnlyStore](../apps/desktop-gpui/src/core/db.rs) uses bundled SQLite,
   read-only open flags and `query_only`. Keyset pagination avoids scanning
   every preceding page. The list renders visible rows; selecting one loads
   [the inspector](../apps/desktop-gpui/src/ui/views/detail.rs), which reuses
   prepared text and metadata on unchanged refreshes.
3. [Recall Lab](../apps/desktop-gpui/src/core/recall_lab.rs) assembles a
   simulated context locally. It can compare a baseline with a different
   budget or a muted note. This is not an audit of a live model request.
4. [The writer](../apps/desktop-gpui/src/core/write_bridge.rs) is separate:
   approved writes go through the configured MCP process, never a writable
   handle to the user's store in the viewer.

See [reproduction commands and measurements](desktop-perf.md) and the
[packaging runbook](releasing.md).

## What it shows

- **List, Page Header, Scopes & Pagination.** A virtualized list under a
  two-line page header (`STORE / ALL`, title, tabular summary with `showing N
  of total` while paginated plus `last write`, right-aligned **Filter** /
  **Sort**), `120 ms` debounced FTS5 search (`"Search memories · type: tag: ns:"`)
  promoting scope prefixes (`type:`, `tag:`, `ns:`, `provenance:`,
  `has:contradiction`, `is:stale`, `after:YYYY-MM-DD`, `trust:<N`,
  `is:quarantined`) into removable pill chips, namespace/type/provenance/
  contradiction/stale filters (scrollable inside `900×600`), three sort orders,
  SQL keyset pagination (`500` first page + `250` per page past 500), and
  **Row density** (`Comfortable 64 px` / `Compact 48 px`).
- **Today / Brief (`Today`).** A pure-SQLite daily digest grouped into `New`,
  `Changed`, `Expiring`, `Contradictions`, and `Needs attention` with `View all →`
  filter drill-down and an empty state (`"Nothing changed in the last 24 hours"`).
  `New` and `Changed` cover the last 24 hours; `Contradictions` and
  `Needs attention` are standing issues rather than a 24-hour window.
- **Review queue (`Review`).** Lists candidate memories from `memos_review` when
  Write mode (MCP) is active; read-only mode shows an
  `"Enable write mode to review"` banner without starting the writer. Per-row
  **Approve** / **Reject** actions update the store and health immediately.
- **Store card & Health.** A pinned sidebar Store card displays the memory
  count, 0–100 health bar, and **Open health →**, opening a `520 px` health modal
  with `56 px` quick-filter fix cards for contradictions, stale notes,
  low-trust writes, and duplicates.
- **Detail, Time block & sticky header.** Content, tags, entities, causal
  connections, contradictions, a tabular **Time** section under **Details**
  (`Created`, `Updated`, `Last read` relative + absolute / `"Never recalled"`,
  `Reads`, plus `Expires`, `Valid from`, `Valid to` when set), technical metadata,
  copyable citations (`Segoe Fluent Icons` on Windows), and a `40 px` sticky
  header when scrolled (`>= 56 px`). Below 1600 px the detail pane overlays the
  list instead of squeezing it.
- **Opt-in MCP writing, Ingest & Preflight.** Off by default (`read-only`).
  Toggling **Write mode (MCP)** runs a schema preflight (`nodes.metadata`,
  `edges.metadata`, temporal columns, `node_tags`, `contradictions`); older stores
  keep write mode disabled with a clear human migration prompt instead of raw
  SQLite errors. Compatible stores connect via `npx -y @mem-os/sdk mcp` (or
  `memos mcp`), unlocking **Ingest** (`memos_ingest` modal with native folder
  picker, presets, extensions, chunk size, recursive option, and count summary),
  **New memory**, **Edit** (`memos_store` + `memos_supersede`), and **Forget**
  (`memos_forget`) with humanized error banners.
- **Receipts and provenance.** Trust, importance, read count, origin, causal
  lineage, and tamper-log entries with chain hashes. Memories without receipts
  say so explicitly.
- **Graph & linked hover.** Five modes — namespace, tag, entity, temporal, and
  contradictions — with padded Fit view, top-10/selected label LOD hidden below
  `0.40` zoom with bounds clamping and `1 px` text halos, `35%`/`70%` edge
  opacities, soft radial halo behind the `2 px` selected ring, and synchronized
  List ↔ Graph hover highlighting.
- **Dream diff, Saved views & Context.** Read-only tamper timeline, custom saved
  filters, live WAL strip, and “What the AI sees” prompt preview.
- **Tools (16 targets).** Detection and launch plans for Claude Code, Codex,
  Cursor, Windsurf, Cline (print-only), OpenCode 2.x vs legacy 1.x (`opencode --version`
  disambiguation), Gemini CLI, Hermes Agent (print-only), `.dsh` (`$DSH_HOME`/binary
  detection, print-only `memos.patch.yml` without modifying `cordis.patch.yml`),
  Kilo, Pi, OpenClaw (print-only), Zed (print-only), Goose (print-only), and
  Continue. Global configs are never modified.

## Read-only SQLite & Opt-In Write Mode

Every direct SQLite connection from Rust opens with:

- `SQLITE_OPEN_READ_ONLY`
- `PRAGMA query_only = ON`
- `PRAGMA busy_timeout = 5000`

The Rust crate contains no `INSERT`, `UPDATE`, `DELETE`, `CREATE`, `ALTER`, or
`DROP` statements. Schema introspection tolerates older and newer stores:
missing optional tables or columns degrade cleanly to empty facets rather than
failing to open.

When **Write mode (MCP)** is toggled on in Settings, writes route through a
persistent MemOS MCP stdio subprocess (auto-discovering `memos` on `PATH`, then
a sibling/repo `dist/cli.js mcp`, then `npx -y @mem-os/sdk mcp`; switchable via
**Use local CLI** in Settings) with `MEMOS_DB_PATH` and `MEMOS_MCP_TOOLS=all`.
The bridge discovers capabilities over `MCP 2026-07-28` (`server/discover` +
per-request `_meta`, with legacy `initialize` `2025-11-25` fallback only if
unsupported) and gates `memos_review`, `memos_ingest`, `memos_audit_answer`,
and `memos_explain_recall` on the live `tools/list` inventory so `24`-tool
writers show an actionable capability card instead of raw `-32602` errors,
keeping embeddings, provenance, contradiction scans, and tamper logs consistent
with the CLI and SDK.

## Portable Linux AppImage

For a single-file preview on a modern x86_64 Linux desktop, download
the `.AppImage` and `SHA256SUMS.txt` from the same release. In the download
folder, replace `VERSION` with the release version:

```bash
image="memos-desktop-VERSION-linux-x64.AppImage"
awk -v file="$image" '{name=$2; sub(/^\*/, "", name); sub(/^\.\//, "", name); if (name == file) print}' SHA256SUMS.txt |
  sha256sum --check --strict - &&
  chmod u+x "$image" &&
  "./$image" --sample
```

Omit `--sample` to open your own workspace. No root access or package
manager is needed. If FUSE cannot mount the image, try:

```bash
"./$image" --appimage-extract-and-run --sample
```

The AppImage is a native app, not a sandbox. It targets glibc-based systems
with a working Vulkan driver and a Wayland or X11 session. Older glibc
versions, musl-based distributions and ARM systems are not covered by this
build. Try the [Flatpak reader](../packaging/flatpak/README.md) if the host
libraries are too old. To update, close the app and replace the image with
a verified newer download. Your store is separate from the executable.

## Omarchy and Arch Linux

The x86_64 native package targets Omarchy's Hyprland desktop. It uses
the same Linux binary as the tarball, plus launcher metadata and icons.
It is a direct download, not an AUR or official repository package.

Once a release includes the `.pkg.tar.zst`, download that file and
`SHA256SUMS.txt` into an otherwise empty folder. From that folder:

```bash
sha256sum -c --ignore-missing SHA256SUMS.txt &&
  sudo pacman -U ./memos-desktop-*.pkg.tar.zst
```

Confirm the package name and checksum before installation. Launch
**MemOS** from the app launcher, or run `memos-desktop --sample` to try
it without a personal store. Use `pacman -U` again for a newer download;
these builds do not add a package repository or modify Hyprland settings.
The [Flatpak reader](../packaging/flatpak/README.md) is a separate option.

If no window appears, run `memos-desktop --self-test` and check
`vulkaninfo --summary` (from `vulkan-tools`). The Vulkan loader needs a
working driver for your GPU. For file picker issues check the desktop
portal and its file chooser backend. Include the Omarchy version, GPU
and `memos-desktop --support-report` when reporting an issue.

## Run it

```bash
cd apps/desktop-gpui
cargo run -- --db ~/.memos/memos.db
```

The database path resolves in this order: `--db`, `MEMOS_DB`, then
`~/.memos/memos.db`. If the file or `nodes` table is missing, the app shows the
resolved path and the command to create a store.

Useful flags:

| Flag | Purpose |
| --- | --- |
| `--sample` | Explore a disposable read-only sample in its own process. |
| `--safe-mode` | Ignore saved settings without replacing them. Start with integrations and ambient motion off. |
| `--open-backup PATH` | Verify the desktop backup and its companion manifest before inspecting it read-only. |
| `--support-report` | Share versions and session state. No paths, install ID, memory content or query text. |
| `--diagnostics` | Local troubleshooting only: includes install ID, DB path, table counts, log paths and harness detection. |
| `--startup-report <path>` | Write a JSON startup timeline. |
| `--smoke-exit-after-first-frame` | Exit after the first frame and initial DB load; used for timing. |
| `--self-test` | Exercise onboarding, DB resolution, harness detection, and core views without input. |
| `MEMOS_DESKTOP_HOME` | Override the settings/log directory for isolated runs. |

## Memory Atlas preview

Choose **Explore sample** on first run or launch with `--sample`. Find
`install dependencies`, then open **Graph > Namespace > 3D Preview**.
The red dashed link joins two conflicting decisions. Inspect each source
before deciding which one to keep. No edit or writer is required.

In Namespace and Contradictions, `D` switches projection. Drag to orbit,
Shift-drag to pan, scroll to zoom, `[` / `]` to rotate by keyboard and `0`
to reset. `F` focuses on direct neighbors. The initial depth axis encodes
creation time, not validity or trust. Unknown dates and clusters occupy
the middle plane. The graph does not count layout aids as relationships.
List and 2D remain available.

After **Back up**, keep the database and `.manifest.json` together. Choose
**Open backup read-only** to check the saved copy without replacing your
store. The check compares SQLite integrity, row counts and file size; it
does not prove authenticity. Never copy a live WAL database by itself.

## Recall Lab

Press `R` (or open **Recall Lab** from the Command Palette or
**View** menu) to simulate local hybrid recall against SQLite without touching
the database or network:

- **Compare prompts:** Choose **Set baseline** (`Ctrl/Cmd+B`), then change
  a query, budget, time or mute. **Show changes** (`Ctrl/Cmd+D`) lists
  additions, removals and moves by prompt slot. The baseline stays in
  memory only until cleared or the lab closes.
- **4-signal attribution bar:** Lexical (FTS5), Importance, Trust, and
  Ebbinghaus Recency + read reinforcement, plus normalized Shannon focus/entropy.
- **Bitemporal "As-Of" time-travel:** Scrub backward (`Now`, `24h`, `7d`, `30d`,
  `90d`) using `created_at` / `valid_from` / `valid_to` with live `+gained`,
  `-lost/superseded`, and `~re-ranked` diffs.
- **Counterfactual What-If & Redundancy Detection:** Mute any memory
  non-destructively to watch cut memories promote into the token budget, or flag
  and one-click mute near-duplicate memories wasting context tokens.
- **Context budget & U-shape export:** Interactive `1k`–`16k` token gauge,
  U-shape attention ordering, and one-click **Copy Prompt** / **Copy Markdown**.
- **CLI parity:** `memos recall-lab [query] [--as-of 7d] [--budget 2000] [--exclude id1,id2] [--json]`.

## Keyboard

`Ctrl/Cmd+K` opens the command palette, `R` opens Recall Lab,
`Ctrl/Cmd+F` focuses search, `Ctrl/Cmd+1` and `Ctrl/Cmd+2` switch list/graph,
`j`/`k` and arrows move the selection, `Enter` opens the detail pane,
`Home`/`End` jump, and `?` opens the shortcut sheet.

## Performance

The release gate asserts FTS5 p95 under 30 ms and graph layout under 250 ms on a
10k-node synthetic store; the 50k test asserts RSS under 200 MB. Numbers vary
with GPU state and system load, so reproduce them locally:

```bash
cargo test --release --test smoke_bench -- --nocapture
```

The two benchmark cases serialize themselves. Running them concurrently made
the 10k p95 gate flaky because the 50k setup competed for CPU and disk.

## Privacy

Memory text, summaries, tags, and search queries are never written to logs,
analytics, or crash reports. Crash reporting is opt-in and off by default; the
scrubber removes paths, usernames, and hostnames while keeping app version,
OS/arch, error kind, and a random install id.

## Related docs

- [Desktop performance benchmarks](desktop-perf.md) — startup, search, graph,
  and memory footprint measurements.
- [Releasing MemOS Desktop](releasing.md) — Windows `.msi`, macOS `.dmg`,
  Linux `.deb`/`.rpm`/Flatpak packaging and code-signing hooks.
- [Memory Explorer MCP App](mcp-apps-explorer.md) — the in-chat graph explorer.
- [Retrieval flight recorder](retrieval-debugging.md) — explain and replay
  retrieval decisions.
