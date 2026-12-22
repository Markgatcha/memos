# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Local recall and search

- SDK fidelity recall follows unambiguous, explicitly marked corrections within a namespace and includes `correctedFrom`. Use `followCorrections: false` for direct matches only.
- Desktop v0.0.1: Recall Lab adds per-ID explanations, a correction timeline, labeled accuracy checks and an optional term coverage floor. The native CLI exposes `recall-lab --why`, `history`, `accuracy` and `--min-coverage`.
- Writable SQLite SDKs can opt into incremental FTS and planner upkeep with `indexMaintenanceInterval` in seconds. Off by default; no new desktop writes.

- `memos recall "postgres pool size" --fidelity adaptive --json` returns
  evidence with IDs, coverage scores and the text actually served, without
  an embedding provider. The default is verbatim (`L3`).
- Fidelity recall filters by visibility, scope, trust and metadata before
  scoring. It indexes only query-term matches instead of building a full
  vocabulary for each note. Quarantined imports stay out of ordinary recall.
- Current searches exclude scheduled and expired notes before ranking.
  Cached hits cannot outlive their validity or TTL. Stopwords and embedded
  substrings such as `npm` in `pnpm` no longer rescue weak semantic matches.
- The separate Rust `memos-read` adds strict full-text matching and a
  `pack` command for exporting a budgeted Recall Lab simulation.

### Changed - Consolidation is reversible and resolves clear contradictions

- `memos consolidate` / `MemOS.consolidate()` no longer hard-deletes merged
  duplicates. The merge stage keeps folded memories as history (`validTo`
  set) and links them to the canonical memory with a `temporal_precedes` edge.
  The canonical memory is the one with the strongest provenance. It gets the
  tag union, the highest importance, and the summed access count, and its
  ledger (`metadata.consolidation.merges`) holds every folded id and source
  ref.
- Matching is now conservative: identical normalized content, or cosine
  similarity of at least **0.95** (was 0.92) with matching negation and
  numbers.
- New supersede-confirm stage: unresolved write-time contradiction candidates
  are resolved only when they are a clear same-slot replacement (or a
  retraction) from a source at least as trusted. All other pairs are left
  unresolved and reported with a reason.
- Quarantined and pending-review memories are never touched. Memories
  released from quarantine are reported as `heldForReview` instead of being
  folded.
- New `memos consolidate --undo <action-id>` / `MemOS.undoConsolidation()`
  reverses a merge or supersession. Also new: `--no-merge`, `--no-supersede`,
  and `--merge-threshold`. `ConsolidateResult` gains `supersessions`,
  `contradictionsLeft`, `heldForReview`, `mergeTruncated`, and
  `recoveredMerges`.
- Safety rules:
  - A subject change is never treated as a replacement.
  - Image memories merge only on an equal content digest.
  - Signed numbers must match.
  - Interrupted merges are rolled back on the next pass.
  - Undo runs newest first per canonical memory.
  - `revert` never treats a merged duplicate as a previous version.
  - `memos dream` counts confirmed replacements as superseded.
  - Watch mode and `memos dream` print undo ids.
- `dedupe()` itself is unchanged. It is still destructive and is no longer
  called by `consolidate()`.

### Fixed - `memos encrypt` / `memos decrypt` with the store open elsewhere

Conversion swapped the database file without checking whether another
process (MCP server, desktop write mode, an agent) still had it open. On
Windows it failed halfway with a raw `EBUSY` and left a `.tmp` file behind.
On Linux and macOS it swapped the file under the running process, and that
process's `-wal`/`-shm` stayed next to the converted file; when encrypting,
that WAL is plaintext. Conversion now folds the WAL into the main file and
leaves WAL mode first, which SQLite only allows with exclusive access. It
refuses with a clear message while the store is in use, and moves any
leftover sidecar next to the kept `.bak` file.

### Fixed - Markdown export/import round trip

`memos export --format markdown` wrote frontmatter values in bare quotes,
and the importer split tags on commas and stripped every `"`. Untagged
memories came back with one empty tag (`tags: []` parsed as `[""]`), and
tags containing quotes, commas or backslashes were mangled. Export now
writes JSON-quoted scalars (valid YAML, the same output for plain tags),
and the importer parses them exactly, keeping the lenient form for
hand-written files. The desktop Markdown export uses the same quoting.

### Fixed - HTTP server auth with a non-ASCII `Authorization` header

With `MEMOS_API_KEY` set, a header containing non-ASCII bytes made
`hmac.compare_digest` raise, so the server answered 500 instead of 401. The
check now compares bytes.

### Security - memfs mount paths stay inside the mount

`memos mount` / `memos sync` trusted the `path` of every entry in
`.memfs-manifest.json`. A hand-edited or malicious manifest (for example one
committed to a shared repository) could point a sync write outside the mount
directory, including through `..` segments or Windows backslashes. Manifest
entries whose path is absolute, uses backslashes, or has empty, `.` or `..`
segments are now dropped, and `memfsAbsolutePath` refuses such paths.

### Fixed - `memos backup` and `memos restore` on a live store

- `memos backup` copied only `memos.db`. With the MCP server, the desktop app
  or an agent holding the store open, recent commits were still in
  `memos.db-wal` and were left out of the backup. Backups now checkpoint the
  WAL and copy under SQLite's write lock, so every committed write is
  included. Encrypted stores produce an encrypted backup under the same key.
  The manifest counts no longer reopen the store without its key.
- `memos restore` copied the backup over `memos.db` and left the old
  `-wal`/`-shm` files in place, which SQLite could replay onto the restored
  data. Restore now checks the backup with `PRAGMA quick_check` first and
  refuses while another process has the store open. It replaces the file
  without stale sidecars and keeps the previous store as
  `memos.db.pre-restore-<timestamp>`. `--json` prints a single document.
### Added - Import bridges: mem0 / OpenMemory and MemOS round-trip

- **`memos import-external --source mem0`** imports mem0 / OpenMemory
  exports (`{ results: [...] }`, `{ memories: [...] }`, a bare array, or
  JSON Lines). `text`/`memory`/`content` becomes the memory content,
  `categories` become tags, `created_at` becomes `validFrom`, vendor
  `metadata` is kept under `metadata.importMetadata`, and the vendor id
  under `metadata.importId`. `--source auto` detects the shape.
- **`--source memos`** re-imports `memos export --format json` output
  losslessly: node ids, `createdAt`, content (verbatim), type, tags,
  validity window, namespace, pool, expiry deadline, and the
  `metadata.event` reminder schedule are restored. Re-importing ids that
  already exist is a no-op (counted as skipped); already-expired memories
  are skipped. Auto-detected.
- Imports are **held for review by default**: every imported memory, and
  every `--synthesize` insight, is quarantined (`review:pending`) until
  approved (`memos quarantine release <id>`). `--no-review` on
  `memos import-external` and `memos import` (API: `review: false`)
  admits them to recall immediately.
- `CreateMemoryInput.createdAt` (clamped to the write time) for
  identity-preserving imports.

### Changed - Imported data is explicitly low-trust

Every imported memory is pinned to the `imported` provenance tier
(`source: "external_data"`), so the write gate applies its stricter
low-trust rules. Trust signals in a file (provenance tier, importance,
quarantine state) are never carried over. Vendor metadata is nested under
`metadata.importMetadata` and can no longer collide with MemOS-internal
metadata keys. File-supplied tags never match `review.autoApproveTags`
(the original list is kept in `metadata.importTags`). Imports never run
event-update resolution, so external data cannot reschedule or cancel
existing events. Restored node ids must be filename-safe (others get a
fresh id), and `memos export --format markdown|obsidian` replaces path
characters in ids when naming files.

### Fixed - Import robustness

- Files with a UTF-8 BOM (common for exports saved on Windows) parsed as
  empty; the BOM is now stripped.
- An unparseable export file reported "0 imported, 0 skipped" instead of
  failing; it now errors with the parse reason. JSON Lines files are
  accepted (including a single-record file and files whose first line is
  malformed), with malformed lines counted as skipped. Per-message lines
  (Claude Code session history, `{ role, content }`, `{ sender, text }`)
  import user turns only.
- Newer Claude exports that carry turns in `content` blocks with an empty
  `text` field imported nothing; content blocks are now read.
- Directory imports silently dropped JSON files over 10 MB (ChatGPT's
  `conversations.json` often is). The limit is now 256 MiB, matching
  single-file imports, and oversized files are counted as skipped.
  Single files over the limit fail with an actionable error instead of an
  opaque V8 string-length crash.
- `--source` is validated; unknown values are rejected instead of being
  stored as a tag.
- Content-hash dedupe applies NFC normalization, so composed and
  decomposed unicode spellings of the same text import once.

### Added - Harness connectivity: DeepSeek Harness and OpenCode 2.x

`memos connect` now knows three new targets:

- **`dsh`** (aliases: `deepseek`, `deepseek-harness`) - DeepSeek Harness. dsh
  has no `mcp.json`; its MCP integration is an `@deepseek-ai/dsh-mcp-client` row
  inside a Cordis patch file. `memos connect dsh` prints the row; `--write`
  saves it to a dedicated `~/.dsh/memos.patch.yml` (never your
  `cordis.patch.yml`). Tools are namespaced `mcp__memos__<tool>`.
- **`opencode`** (aliases: `opencode-v2`, `opencode2`) - OpenCode 2.x / latest.
  Writes the V2 `mcp.servers` shape, which rejects the old `mcp.<name>`
  layout. `--with-session-hook` also writes the session-hook plugin
  (`Plugin.define` + `ctx.event.subscribe()`) at
  `.opencode/plugins/memos-session-hook/index.ts` and wires it into the
  `plugins` array.
- **`opencode-v1`** (alias: `opencode1`) - OpenCode 1.x. Writes the legacy
  `mcp.<name>` shape and, with `--with-session-hook`, the V1 session-hook
  plugin (`event` hook) wired into the `plugin` array.

Breaking note: `memos connect opencode` now writes the OpenCode V2 shape
instead of the 1.x shape. OpenCode 1.x users should run
`memos connect opencode-v1` instead. The generated OpenCode session-hook
plugin also moved from the V1-only `"session.deleted"` hook-key style to
correct V1 and V2 forms; the previous V1 output would never have fired.

Harness attribution now detects DeepSeek Harness via its runtime-injected
`DSH_HOME` / `DSH_SHELL` environment variables (slug: `dsh`).

### Added - MemOS Desktop 0.0.1 (Rust/GPUI)

The native memory explorer for the MemOS store lives at
`apps/desktop-gpui` (`memos-desktop` 0.0.1). It opens the SQLite database
directly through bundled `rusqlite` with no Node sidecar, WebView, or Electron;
every Rust connection stays read-only (`SQLITE_OPEN_READ_ONLY`,
`PRAGMA query_only = ON`), and writes route through an opt-in MCP writer so
embeddings, provenance, contradictions, and tamper receipts remain intact.

- **Today / Brief** daily workspace for new, changed, expiring, contradicting,
  and attention-needed memories, with live sidebar badges and filter drill-down.
- **Review queue and document Ingest** over MCP (`memos_review`,
  `memos_ingest`), with capability preflight, human error states, and native
  file/folder pickers.
- **Opt-in write mode** with `MCP 2026-07-28` (`server/discover` + per-request
  `_meta`, legacy `initialize` fallback), local-CLI discovery, schema preflight,
  New/Edit/Forget flows, and confirmation dialogs.
- **Keyset pagination** past the 500-row ceiling (`500` first page + `250` per
  page), removable search-scope chips, and tabular Detail timestamps.
- **Five graph modes** (namespace, tag, entity, temporal, contradictions) with
  padded Fit view, label LOD, daylight-separated temporal columns, linked
  List ↔ Graph hover, and cluster overflow counts.
- **Store Health, Dream Diff, receipts/provenance, live memory strip, and
  "What the AI sees"** context preview with token estimate and copy.
- **Warm obsidian surface system** (dark and light) with a Windows Mica
  backdrop and warm-glass floating surfaces (alpha palette, popovers, and
  dialogs with a 1 px top highlight), unified Segoe Fluent/MDL2 icons, a
  compact `56 px` icon rail at `900×600`, 64/48 px row density, and refined
  modals.
- **16-harness Tools detection** with OpenCode 2.x vs 1.x version
  disambiguation, DeepSeek Harness (`dsh`) Cordis plans, print-only badges, and
  non-mutating launch/connect plans.
- **AccessKit roles/labels**, keyboard navigation, reduced-motion support, and a
  Windows DWM caption that follows the app theme on the visible top-level HWND.
- **Embedded app icon** (`assets/memos-icon.ico`) and persisted window bounds,
  sort, and last view.

Also updated CLI `memos retrieve` text output to print `Updated` and
`Last accessed` timestamps.

See `apps/desktop-gpui/CHANGELOG.md` for earlier build notes and measured
startup/search/RSS figures.

### Added - Retrieval flight recorder

Opt-in `recall_traces` capture records what a search actually saw: per-leg
candidates and timings, fusion contributions, rerank/MMR deltas, and the first
leg that introduced each final item. Tracing is off by default and the disabled
path is a single boolean check.

- `memos explain-recall <trace-id>` (CLI, SDK `explainRecall`, opt-in MCP
  `memos_explain_recall`) prints the breakdown, including each item's score
  contributions and originating leg.
- `memos replay <trace-id> --config <file>` recomputes ranking from stored
  candidate scores with no re-embedding and no database re-query, then reports
  added, removed, and reordered items with score deltas. Same input and config
  produce byte-identical output.
- Trace retention defaults to the newest 500 entries, and memory text is not
  stored unless `captureText: true` is explicit.

### Added - Error explainers

Every crash path now has a stable `MEMOS_*` code and a cause/fix card instead
of a bare stack trace. `memos explain-error <code|log>` resolves a code from a
pasted log, the local crash-report files capture the same context, and the
FastAPI server has a last-resort handler that returns the explained error.

### Added - Recall budgets

`search()` now accepts `budget: { maxMs, maxTokens }`. The pipeline picks a
retrieval tier (keyword-only, parallel legs, expansions, full rerank) and
drops optional stages as the deadline approaches; `maxTokens` trims the
result set with the context-pack token estimator.

- `searchWithReceipt()` returns `{ results, receipt }` with the tier that
  ran, per-stage timings, skipped stages and reasons, elapsed time, and the
  token estimate. `degraded` summarises whether anything was cut.
- CLI: `memos search --budget-ms <n> --budget-tokens <n>` prints the receipt.
- MCP: `memos_search` accepts `budget_ms` and `budget_tokens` and returns the
  receipt in `structuredContent`.
- Budgeted searches bypass the query cache (the tier depends on runtime
  timing). Tracing takes precedence over budget degradation so traces keep
  the full pipeline.

### Added - MemFS

`memos mount <dir>` materializes memories as a browsable Markdown tree
(`<namespace>/<YYYY>/<MM>/<slug>-<id>.md`) with YAML frontmatter and a
`.memfs-manifest.json` of content hashes.

- `memos mount <dir> --sync` applies edited files back to the store, creates
  memories from new files, rewrites memory-side changes, and reports
  conflicts (`--conflict memory|file|skip`; default `memory` keeps a backup
  of the edited file).
- `--status` reports pending changes without writing; `--prune` deletes
  memories whose files were removed.
- SDK: `memfsExport()`, `memfsStatus()`, `memfsSync()`.

### Added - Answer audit

`memos audit-answer` splits a generated answer into claims and checks each
against stored memories. It resolves `[mem:...]` citations, detects
contradiction via opposite negation, and reports per-claim status plus
coverage. Exposed on the SDK (`auditAnswer`), CLI, and MCP
(`memos_audit_answer`); the default scorer is deterministic and offline.

Context packs can carry a deterministic `packId` (`audit: "metadata"`,
zero text tokens; `audit: "line"`, ~10 tokens). `auditPackAnswer(packId,
answer)` then reuses the pack's evidence with no retrieval or embeddings
and returns a compact summary (~40–70 tokens). The last 32 packs are kept
in a bounded in-memory LRU.

### Added - LAFS harness

`scripts/bench-lafs.ts` runs the committed golden corpus at several
`budget.maxMs` values and reports recall@5, MRR, p50/p95 wall-clock latency,
tier distribution, and the Pareto frontier, plus a normalized frontier area
(AUF). Budget order is rotated per query so cache warmth is spread evenly.
`--json` and `--out` emit a reproducible artifact.

### Added - Query planner

`search()` now classifies the query into `temporal`, `knowledge-update`,
`aggregation`, `multi-session`, or `abstention` and routes retrieval:

- aggregation doubles the candidate pool (capped at 400);
- multi-session and aggregation enable second-hop expansion unless
  `multiHop` was pinned;
- the intent and matched signals are recorded on `RecallReceipt`.

`memos plan "<query>"` prints the decision; `planner: false` disables it for
one call. Rules are lexical — no model call.

### Added - Drift radar

`memos drift` re-hashes local file sources against the `sourceHash` recorded
at ingest and reports `unchanged`, `drifted`, `missing`, `unreadable`, or
`unsupported`. It groups by source so each file is hashed once, supports
`--root` for relative paths, and `--stamp` writes `metadata.drift` on every
affected memory. Remote URLs are reported, never fetched.

### Changed - Faster Docker CI

The Docker Build job is rebuilt around Buildx and the GitHub Actions layer
cache. The image itself is unchanged — same Dockerfile, same layers, same
contents — but a rebuild no longer redoes the expensive steps.

- **GitHub Actions layer cache** (`type=gha`, scope `memos-ci`). A rebuild
  after a source-only change reuses every unchanged layer, so the `pnpm
  install` and the `pip install` do not run again. `mode=max` is required:
  the default `min` caches only the final stage and would discard the
  `ts-build` stage, which is where the dependency install happens.
  `ignore-error=true` keeps a cache export failure (quota, or the
  read-only cache scope some pull-request events get) from failing an
  otherwise-good build.
- **`.dockerignore`** (new). The Dockerfile copies eight paths; everything
  else was still being sent to the daemon and hashed on every build. The
  context drops from **40 MB to 1.6 MB** in CI, and from **1.6 GB to
  1.6 MB** for a local build once `node_modules/` and `website/` exist.
- **Health check polls instead of `sleep 5`.** The container is probed
  every second and the job returns as soon as `/health` answers, rather
  than always paying a fixed 5 s. The timeout is now 60 s, and a container
  that exits early fails immediately with its logs instead of polling a
  dead port.
- BuildKit cache mounts were considered and deliberately left out: they are
  not exported by `cache-to`, so they would only help within a single
  build while adding a cross-filesystem copy penalty to the `pnpm install`
  layer. Layer caching covers the same ground.

Measured on the same commit, `ubuntu-26.04`, 22-job run:

| | cold (empty cache) | warm (all layers hit) |
|---|---|---|
| `Build Docker image` | 210 s | 48 s |
| Docker Build job | 3.9 min | 1.3 min |

The 48 s that remains is the cache import plus exporting the finished image
into the Docker daemon so the container can actually be started; that work
cannot be cached away.

### Changed — Faster CI: the remaining jobs

- **Coverage is produced once, not nine times.** `pnpm test --ci --coverage`
  ran on every cell of the 3 × 3 TypeScript matrix, but nothing ever read the
  output — no artifact upload, no Codecov, no `coverageThreshold` — and the
  instrumentation roughly doubles the work: the full suite takes **108 s
  without `--coverage` and 222 s with it** (60 suites, 1002 tests) and writes
  31 MB of report files. Coverage is neither OS- nor Node-version-dependent,
  so it now runs on one cell (`ubuntu-26.04` + Node 26) and `lcov.info` is
  uploaded as an artifact. **Every test still runs on all nine cells** —
  only the instrumentation is deduplicated.
- **The native-deps pnpm store cache is removed — it never worked.** It
  declared `~/.local/share/pnpm/store` on the *runner*, while `pnpm install`
  runs inside the distro container, where `@pnpm/store-path` resolves the
  location itself from hardlink topology (it lands on the pnpm home dir when
  the project is itself a mountpoint, as `/repo` is). Mounting that path and
  re-keying still saved an empty entry, and job logs are not reachable from
  this environment to diagnose further, so the step is gone rather than left
  in place pretending to cache: these three jobs keep re-downloading their
  dependency tree, which is what they have always actually done. A working
  version needs the store pinned inside the container and confirmed with
  `pnpm store path`. `.pnpm-store/` is now gitignored regardless, since pnpm
  may place it at a filesystem root.
- **`retrieval-eval` no longer clones full history.** It passed
  `fetch-depth: 0`, but the script only shells out to `git rev-parse HEAD` to
  stamp the report's provenance, and `--check` compares recall@5 / MRR
  against the committed baseline JSON, never against git.

Measured across two runs of the same 22-job workflow:

| | before | after |
|---|---|---|
| `Test` step, the 8 non-coverage cells | 54–117 s | 17–47 s |
| `Test` steps, all 9 cells combined | 751 s | 251 s |
| TypeScript matrix (runner-time) | 18.9 min | 12.2 min |
| Whole workflow (runner-time) | 25.9 min | 18.9 min |

Wall-clock is now dominated by Windows runner variance rather than by the
test suite: the same `windows-latest` cell measured 94 s, 101 s and 203 s
across three runs of identical code.

### Changed — Formatter: Prettier → `bun fmt`

The repo now formats with **Bun's built-in formatter** (`bun fmt`) instead of
the `prettier` package. `prettier` is removed from `devDependencies`.

- **Output is unchanged.** `bun fmt` is Prettier-compatible and reads
  `.prettierrc`; this repo has no Prettier config, so Bun's defaults apply —
  and they match Prettier's defaults. Verified byte-for-byte against Prettier
  3.9.10 over the repo's own sources: **233 of 240 files identical**, the 7
  differences being minified vendor assets under
  `scripts/dataset/locomo/static/`, which Prettier reformats and `bun fmt`
  skips.
- **~97× faster.** `bun fmt --check src` takes ~170 ms where
  `prettier --check "src/**/*.ts"` took ~16.5 s on the same 61 files.
- `format` / `format:check` now run `bun fmt src` / `bun fmt --check src`.
  The scope is unchanged: `src/` holds 61 `.ts` files and nothing else, so
  the old `src/**/*.ts` glob and the new directory argument select the same
  set.
- The pre-commit hook formats with `bun fmt` instead of `npx prettier`.
- **Bun's version is pinned in `.bun-version`** (1.4.4) and CI installs it
  with `oven-sh/setup-bun`. Formatting is neither OS- nor
  Node-version-dependent, so it moved out of the Node 22/24/26 matrix into
  its own job with a single runner.
- `bun fmt` deliberately keeps a few inputs Prettier mangles — `font-family:
  Font\ Awesome` would otherwise become `Font\Awesome` (a hex escape), and
  `x |b` would become a namespace selector instead of a descendant. `bun fmt
  --debug-check` re-parses each file after formatting and fails if the
  meaning changed.

### Changed — Dropped `oxlint-tsgolint`

`oxlint-tsgolint` is removed from `devDependencies`. It was installed but
never used: `.oxlintrc.json` sets `"typeAware": false`, and all 7 configured
rules are syntactic. Enabling type-aware linting was measured to produce
**zero additional findings** on this codebase at ~11× the runtime
(1399 ms vs 126 ms over `src` + `scripts` + `__tests__`), so the dependency
bought nothing. `oxlint` still declares it as an *optional* peer, and with
it no longer a direct dependency pnpm does not install it at all.

### Changed — TypeScript 7.1 beta (temporary)

The native TypeScript 7 compiler moves from 7.0.2 to **7.1.0-beta**
(`@typescript/native` in the SDK, `typescript` in the website). This is a
trial run of the beta and is expected to be reverted once 7.1 ships.

- The build is ~20% faster on this repo (1.6 s vs 2.0 s for a clean
  `tsc` over `src/`).
- The emitted JavaScript and `.d.ts` files are **byte-identical** to the
  7.0.2 output; only the sourcemaps differ, by the addition of an empty
  `sourceRoot` field. The output size is unchanged — the size win of
  TypeScript 7 is in the compiler itself (5.7 MB for the 7.1 beta versus
  24 MB for the JavaScript `tsc`), not in the code it emits.
- The version is pinned exactly (`7.1.0-beta`) rather than a caret range:
  `^7.1.0-beta` resolves to a `7.1.0-dev.*` build, not the beta.

### Changed — Dependency refresh

All dependency manifests are updated to their latest releases:

- **JavaScript** (`package.json`, `pnpm-lock.yaml`, `package-lock.json`):
  `oxlint` 1.88.0 → 1.89.0, plus transitive refreshes.
- **Website** (`website/package.json`, `website/pnpm-lock.yaml`):
  `lucide-react` 1.59.0 → 1.60.0, `postcss` 8.5.30 → 8.5.31.
- **Python** (`pyproject.toml`, `uv.lock`): `fastapi` 0.148.0 → 0.157.0
  (pulls `starlette` 1.9.0), plus `certifi` 2026.10.19, `httpcore2` 2.16.0,
  `httpx2` 2.16.0, `langchain-protocol` 0.0.20.
- **Tooling pins**: the Dockerfile and the native-deps CI matrix installed
  `pnpm@12.8.1` while `packageManager` declares `12.14.0` — both now pin
  `12.14.0`. The Docker image also installed `better-sqlite3@^12.11.1` for
  the bundled SDK while the SDK itself is built against `better-sqlite3`
  13.x; the runtime copy is now `^13.0.3` so the two match.
- **GitHub Actions**: `actions/download-artifact` v4 → v8 in the prebuilds
  workflow; every other action was already on its latest major.

### Fixed

- **Real semantic embeddings no longer silently degrade to the local-hash
  fallback.** `@huggingface/transformers` imports `onnxruntime-common`
  without declaring it, so the copy it resolved depended on what the
  package manager hoisted — here `1.14.0`, dragged in by the legacy
  `@xenova/transformers` peer. That build is CJS-only, so the import threw
  `does not provide an export named 'Tensor'` (and, under Jest's interop,
  produced a `Tensor` class the `onnxruntime-node` native binding rejected
  with `Tensor.location must be a string`). The SDK swallowed both and fell
  back to the deterministic local hash, so semantic search silently
  returned keyword-grade results. A `packageExtensions` entry in
  `pnpm-workspace.yaml` now pins transformers to the `onnxruntime-common`
  version matching its own `onnxruntime-node`, and the fallback reason
  reports the actual import failure instead of claiming the package is
  "not installed".
- **Flaky `dashboard` test failure (CI `Test` step).** `__tests__/tamper-log.test.ts`
  built `MemOS` without an embeddings configuration, so it used the default
  fastembed provider: every `store()` downloaded a ~90 MB model and ran
  ONNX inference in a fire-and-forget promise that outlived the test file.
  The resulting CPU load (and the `Cannot log after tests are done` noise)
  starved the other suites until the dashboard test exceeded its 5 s
  timeout. The tamper-log tests now use the deterministic local-hash
  provider, like the rest of the hermetic suites.

## [1.6.27] - 2026-10-13

### Added — Image memory (vision)

Images are now first-class memories. An image memory is an **ordinary
memory node** whose `content` is a caption, plus the bytes in a
content-addressed blob store (`<dbDir>/memos-images/`). No new
`MemoryType` member: `metadata.image` is the discriminator, so the sync
allowlist, fidelity labels, adapters, and MCP schema all keep working
unchanged.

**Write API** — `addImageMemory(input, opts)` normalizes every input
shape (path, URL, `{ data, mime }` base64, `data:` URL, raw bytes),
writes the blob, and routes the caption through the normal
`storeInner` pipeline — so quarantine screening, provenance,
auto-linking, contradiction scan, and the tamper log all apply for
free. Identical bytes dedupe to one blob and (per namespace) one node.
`deleteImageMemory` unlinks the blob with refcounting, and
`purgeOrphanImages` sweeps blobs no live node references.

**Two retrieval tracks, independent:**
- *Track A (always on)* — the caption is embedded by your normal text
  embedder, so keyword + semantic search find images on every install
  with zero extra downloads.
- *Track B (opt-in via `vision.clip.enabled`)* — the image itself is
  encoded by CLIP into a **separate** vector space
  (`image_embeddings`, its own table and cache namespace), so a query
  can match the pixels when its wording differs from the caption's.
  Fails soft to Track A when the model is unavailable; never throws,
  never substitutes a text vector.

**Read API** — `searchImages(query, opts)` fuses the caption leg and the
CLIP leg by reciprocal rank (the two spaces are not score-comparable);
`imageMemory(ref)` resolves an `[img:…]` ref back to bytes; `listImages`
lists them newest-first.

**Accuracy invariants** (each covered by a test):
- `[img:<ref>]` tokens are **pinned** in `compressText` — split out
  before token-dropping and never dropped, so a caption can never be
  compressed into prose that strands its image.
- The token is appended at **every** fidelity level (L0–L3): a memory
  findable at L0 whose image can't be shown is a broken memory.
- Budget compression keeps the uncompressed form when the compressed
  one would lose the ref (the existing no-win rule).
- A CLIP-only hit now counts as embedding evidence for the relevance
  gate — previously an image surfaced only by the pixel leg looked like
  it had no semantic score and was silently dropped.

**Context packs carry references, never bytes.** `ContextPackItem.images`
holds `{ ref, mime, width, height, kind, caption, sha256, bytes }`, and
TOON appends ` [img:<ref>]` to the content field — deliberately **not**
an 8th column, so the fixed layout (and provider prompt caches) hold.
`contextPack({ images: false })` opts out; a pack with no image nodes is
byte-identical to before.

**Surfaces** — CLI `memos image add|list|search|show|purge`; MCP tools
`memos_image_add` / `memos_image_search` / `memos_image_recall`.

**Disabled by default.** A bare `new MemOS()` creates the (empty)
`image_embeddings` table and nothing else: no new API surface, no
changed search results, no changed pack bytes.

### Changed — search dispatch

`search()` now takes the multi-leg hybrid path when **either** a text
embedding provider is configured **or** the CLIP image leg can
contribute. Gating on the text provider alone left Track B silently
dead on exactly the installs that opted into it
(`embeddings.enabled: false` + `vision.clip.enabled: true`).

### Verified — Python 3.15 support (latest stable, released 2026-10-09)

- **Added Python 3.15 to the supported range.** 3.15.0 shipped on
  2026-10-09 (PEP 790) as the latest stable CPython, so it is now
  exercised in CI and declared via a PyPI trove classifier. No code
  breakage was found: the entire Python surface (`memos.server.main`,
  `memos.server.routes`, and all three adapters) imports, builds and
  runs unchanged on 3.15, and the dependency stack (fastapi 0.143,
  uvicorn 0.54, pydantic 2.14 / pydantic-core 2.50, starlette 1.7)
  publishes 3.15 wheels.

- **Checked against the 3.15 removal list.** Nothing removed or changed
  in a breaking way in 3.15 is touched by this project — notably
  `collections.abc.ByteString`, `pathlib.PurePath.is_reserved`,
  `glob.glob0/glob1`, `platform.java_ver`, `sre_compile`/`sre_constants`/
  `sre_parse`, `typing.ByteString`, `typing.no_type_check_decorator`,
  the keyword form of `NamedTuple(...)`/`TypedDict(...)`,
  `zipimport.zipimporter.load_module`, `wave` mark methods,
  `datetime.strptime` with a bare `%d`, the `sysconfig.is_python_build`
  `check_home` parameter, and `threading.RLock` positional args. The
  `sqlite3.connect` keyword-only tightening is satisfied — the backup and
  restore CLI paths call `sqlite3.connect(db_path)` with a single
  positional argument.

- **Pinned UTF-8 on the backup manifest.** Python 3.15 makes UTF-8 the
  default text encoding (PEP 686). `memos/server/main.py` was writing and
  reading `*.manifest.json` through the locale default, so the read/write
  pair only agreed by accident and was lossy for non-ASCII payloads on
  Python ≤ 3.14 (Windows: cp1252). Both sides now pass `encoding="utf-8"`
  explicitly, which is the PEP 686 recommendation and makes behaviour
  identical across 3.11–3.15.

- **Validation matrix.** `pytest`, `ruff check`, `ruff format --check`,
  and a full end-to-end pass of the REST API, CLI backup/restore,
  path-escape guard, and the dead-bridge 503 fallback were run on
  Python 3.11, 3.12, 3.13, 3.14 and 3.15 — 5/5 green on every version.
  Wheel metadata was rebuilt and confirmed to carry the 3.15 classifier.

### Fixed — flaky concurrency test (CI red on TypeScript ubuntu-26.04 / Node 24)

- **`EmbeddingQueue concurrency › custom concurrency is honored` no longer
  asserts on wall-clock elapsed time.** The test bounded total runtime at
  250 ms; on a loaded CI runner it measured 423 ms and failed the whole
  `TypeScript (ubuntu-26.04, Node 24)` job (937/940 tests otherwise green).
  Elapsed time was never the property under test — it also absorbs the
  queue's `batchLingerMs` coalescing delay, timer granularity, and arbitrary
  scheduler preemption. The test now asserts the actual observable: the
  high-water mark of simultaneous `embed()` calls (`peakInFlight === 4` for
  8 jobs at concurrency 4), plus a `<= 4` ceiling so the cap can never be
  exceeded even momentarily. This is deterministic — the scripted provider
  only resolves after its delay, so a wave's calls must overlap.
  Verified by mutation: forcing `concurrency = 8` makes the test fail with
  `Expected: 4, Received: 8`, so it still catches a real regression.
  Stable across 5 consecutive runs.

### Full-dataset LoCoMo re-run — fast config wins twice

- **83.2% Hit@10 / 77.9% EvRec@10 / 72.5% AllEv@10 / MRR 0.642 / nDCG
  0.656** on all 10 conversations — above the previous full run (80.9 /
  75.6 / 70.3 / 0.633) at **79.7 min instead of 266.6 min (3.3×)**. Config:
  0.5/0.5 fusion + rerank-100/depth-100 + `--rerank-max-doc-chars=600` +
  `--semantic-dedup`. Per category: single_hop 89.7%, multi_hop 86.9%,
  temporal 85.4%, adversarial 73.3%, open_domain 53.3% Hit@10.

### Weak-cell ablations — balanced fusion wins with a real embedder

- Ablated the weak benchmark cells on convs 0-1 with rerank-200/depth-200:
  `ftsOperator=OR` is a wash (80.1% Hit@10, multi_hop AllEv drops — OR
  floods the pool with partial matches); **`0.5/0.5` fusion wins overall
  AND on the weak cells**: Hit@10 83.1% (+1.6pp), EvRec@10 77.9% (+2.3pp),
  AllEv@10 73.2% (+3.0pp), open_domain Hit 72.7% (+9.1pp), multi_hop AllEv
  30.2% (+6.9pp). Recommendation recorded: 0.5/0.5 with a real embedder +
  reranker; 0.8/0.2 stays the default for the hash embedder. Artifacts:
  `scripts/bench-locomo-ablation-{or,5050}.json`.

### Added — UX + token budget + memory knob + package updates

- **`memos doctor`** — one-command health check: store counts, per-model
  embedding counts, partial embedding coverage (→ reindex suggestion),
  embedding endpoint reachability, a live semantic-search probe, and rerank
  endpoint health. `--json` for scripts.
- **Token-lean MCP defaults**: `memos_context_pack` now serializes as
  **toon-compact** by default (~70% fewer tokens than JSON, identical
  information); `memos_search` accepts **`compact: true`** for trimmed
  results (id, content, score, type, tags).
- **`storageOptions.vectorCacheEntries`** — bound the in-process parsed
  vector cache (default 25,000 ≈ 100MB at 1024 dims).
- **Package updates**: jest 30.5.1, oxlint 1.81.0, tsx 4.23.13,
  zod 4.5.4, @swc/core 1.16.2, @types/node 26.4.1; devDependency
  `@huggingface/transformers` 4.2.0 added (real fastembed coverage).
  `FastEmbedEmbeddingProvider` fixed for the v4 callable-pipeline API —
  the previous `.feature` call shape never worked on the maintained
  package. FastEmbed real-pipeline tests spawn a plain node process
  (onnxruntime tensors live in Node's realm, which jest's VM realm
  rejects).

### Results — full-dataset benchmarks (LFM2.5 + prefixes + two-stage rerank)

- **LoCoMo, all 10 conversations (1,986 questions)**: Hit@10 **80.9%**,
  EvRec@10 **75.6%**, AllEv@10 **70.3%**, MRR 0.633, nDCG@10 0.643
  (hash-baseline session start: 62.6% / 52.5%). Per category: single_hop
  87.0%, multi_hop 83.7%, temporal 81.9%, adversarial 73.1%, open_domain
  51.1% Hit@10.
- **HotPotQA distractor (500 questions, ~4.9k-paragraph corpus)**:
  Hit@10 **100%**, EvRec@10 **96.3%**, AllEv@10 **92.6%**, MRR 0.977 —
  comparison questions perfect, bridge 95.4% EvRec@10. Committed result
  JSONs: `scripts/bench-locomo-noapi-results.json`,
  `scripts/bench-hotpot-results.json`.

### Performance — in-memory vector cache + cache hygiene (bug hunt wave 2)

- **In-memory vector cache in `SQLiteStorage`.** The semantic leg re-fetched
  EVERY stored vector BLOB from SQLite on every query (a 5.5k-memory store
  memcpy'd ~22MB per query; a 10-conv LoCoMo run memcpy'd ~35GB over its
  lifetime). `querySimilarEmbeddings` is now two-phase: a cheap id-only
  SELECT, then vectors served from a bounded (25k-vector) parsed
  `Float32Array` cache with chunked miss-fetch and exact invalidation on
  `saveEmbedding` / `deleteEmbeddingsByModel` / `deleteAllNodes`.
- **Fixed: search cache could grow unbounded.** Eviction only removed
  EXPIRED entries — a sweep of unique queries (i.e. every benchmark) pushed
  the cache past its 128-entry cap forever. Now falls back to oldest-first
  eviction.
- Verified: full suite green; stage profile warm query ≈ 50ms
  (embed 7.6 + FTS 3.2 + semantic 8 + hybrid+rerank 18.4).

### Performance — benchmark + server throughput (results identical)

- **Rerank server batch sizing: 200-doc rerank 0.73s → 0.07-0.11s (~7-10×).**
  llama-server was processing 200 (query, doc) pairs in 2048-token waves;
  `-c 16384 -b 16384 -ub 8192 --parallel 4` cuts the wave count ~4×.
  Launch recipe updated in `docs/benchmark-comparison.md`.
- **Zero-copy Float32Array vector decoding.** `querySimilarEmbeddings`
  decoded every stored vector element-by-element (`readFloatLE` per
  component — millions of calls per query on large stores); BLOB rows now
  go through an aligned `Float32Array` view (`cosineSimilarity` widened to
  `ArrayLike<number>`; legacy JSON rows keep the old path). Values are
  bit-identical.
- **Internal searches skip the reranker.** The evidence-learning candidate
  pass (8 candidates per store) hit the cross-encoder on every `store()`;
  it evaluates ALL candidates by pair similarity, so ordering never changes
  its decision — `hybridSearch(..., { internal: true })` now skips rerank
  there. User-facing `search()` and `contextPack()` still rerank.
- **Batched ingestion in the benchmarks.** `embeddingQueue` gained
  `batchSize` forwarding through `MemOSConfig` (it existed on the queue but
  was silently dropped by the constructor); benches now ingest with
  `concurrency 4 + batchSize 16` over the OpenAI-compatible array-input
  endpoint — LoCoMo ingestion 120s → 7.7s (15×), full 2-conv run ~20 min →
  ~7 min. Hit/Recall metrics are unchanged; MRR wiggles ±0.3% from GPU
  batch-shape float non-determinism (inherent to batched inference, not a
  code change).

### Added — "plugin for any harness" distribution + peer benchmarks

- **MCP server now exposes the FULL capability surface: 6 → 14 tools.** The
  SDK rewrite had silently dropped the temporal/trust/extraction tools the
  changelog claimed. New tools: `memos_context_pack` (token-budgeted
  TOON/TOON-compact prompt-injection slice — the main tool for coding
  agents), `memos_search_temporal`, `memos_set_validity`, `memos_supersede`,
  `memos_set_trust`, `memos_extract_facts`, `memos_diagnostics`,
  `memos_reindex`. Server `instructions` now tell agents to proactively
  store durable facts and recall with `memos_context_pack`.

- **`memos connect <target>`** — registers the stdio MCP server with any
  agentic harness: `claude-code` (prints `claude mcp add ...` + writes
  project `.mcp.json`), `cursor`, `windsurf`, `cline`, `opencode`, `codex`
  (TOML), `gemini`, `generic`. Prints config by default; `--write` saves
  it (`--force` overwrites). `MEMOS_DB_PATH` / `MEMOS_EMBEDDING_*` env vars
  travel into the generated config automatically. `memos mcp` now also
  honors `MEMOS_EMBEDDING_*`.

- **Claude Code plugin + marketplace** (`plugin/`, `.claude-plugin/marketplace.json`):
  `/plugin marketplace add Markgatcha/memos` → `/plugin install
  memos@memos-marketplace` bundles the MCP server, `/memos` + `/recall`
  slash commands, and the `memos-memory` skill (when to store / recall /
  supersede). Docs: `docs/integrations.md`.

- **Memory-haystack benchmark** (`scripts/bench-haystack.ts`) — the
  needle-in-a-haystack test adapted to memory stores: 1k-10k distractor
  memories with unique access-code needles planted across depths.
  Local-hash default: Hit@1/Hit@10/MRR/latency per corpus size
  (100% Hit@1 at 1k, p50 10ms; runs CPU-only, deterministic).

- **HotPotQA retrieval-only benchmark** (`scripts/bench-hotpot.ts`) — the
  multi-hop QA dataset Cognee uses in its published memory evals (vs Mem0,
  Graphiti, LightRAG). 500 validation questions, ~4.9k deduplicated
  Wikipedia paragraphs ingested corpus-wide, scored by supporting-paragraph
  title ID matching (Hit@K / EvRec@K / AllEv@K / MRR / nDCG, bridge vs
  comparison). Dataset fetched from the HuggingFace datasets-server API
  (CC BY-SA); runs with any provider + the two-stage reranker.


### Added — two-stage reranking (the big retrieval lever)

- **`experimental.rerank` — cross-encoder re-scoring after fusion.** The
  first stage (hybrid search) recalls; a cross-encoder served over HTTP
  `POST {endpoint}/rerank` (llama-server `--rerank` with
  `bge-reranker-v2-m3-Q8_0`) re-scores the top-`candidates` fused results
  and the final ranking follows it. Logits are squashed to [0,1] into
  `scores.rerank`; unranked candidates keep fused order behind the head;
  a downed endpoint degrades to the fused order (graceful). Bench flags:
  `--rerank-url= --rerank-model= --rerank-candidates= --candidate-depth=`.
  Measured on LoCoMo convs 0-1 (302 questions, LFM2.5 + prefixes, default
  fusion): Hit@10 68.2% → 81.1%, EvRec@10 63.4% → 75.5%, AllEv@10 58.9% →
  70.2%, MRR 0.469 → 0.606, nDCG@10 0.494 → 0.629. Reranking a wider head
  is strictly better (rerank-50 76.8% < rerank-200 81.1%).

- **`SearchFilter.candidateDepth`** — widens the per-leg recall pool beyond
  `max(limit*4, 20)` for rerank/expansion pipelines.

- **Bench: `--group-turns`** ingests conversational exchanges (utterance
  pairs) as one memory carrying both dia_ids. NET-NEGATIVE on LoCoMo
  (Hit@10 68.2% → 66.6%; multi_hop collapses: fused nodes waste slots on
  the partner utterance) — kept as an off-by-default ablation flag with
  honest numbers. (LoCoMo sessions strictly alternate speakers, so
  same-speaker grouping is a no-op on this dataset.)

### Added — asymmetric-embedding support, retrieval tuning & fixes (LFM2.5 wave)

- **Asymmetric query/document prefixes are now live end-to-end.** Retrieval
  models trained with query-side instructions (Liquid **LFM2.5-Embedding-350M**,
  e5) silently degrade without `"query: "` / `"document: "` — and the hot path
  never applied them. `semanticSearch()` now routes queries through
  `embedQuery()`; `OpenAICompatibleEmbeddingProvider` (llama.cpp / vLLM /
  OpenAI) gained `queryPrefix` + `documentPrefix` options, `embedQuery()`,
  and a true `batchEmbed()` (one array request); `OllamaEmbeddingProvider`
  gained `documentPrefix` + `batchEmbed()` and its `embedDocuments()` no
  longer references a nonexistent method. Prefixes flow from
  `EmbeddingConfig.queryPrefix/documentPrefix` and are applied inside the
  providers, so every call site (store, dedupe, extractFacts, reindex) is
  covered. Verified: no-prefix vs prefix on LoCoMo convs 0–1 (302 questions,
  0.9/0.1 fusion) → EvRec@10 62.8% → 63.7%, nDCG@10 48.6% → 49.6%.

- **`EmbeddingQueue` micro-batching (`embeddingQueue.batchSize`).** Workers
  drain up to `batchSize` pending jobs into one `batchEmbed()` call (group
  pickup is deferred one microtask so synchronous ingest bursts coalesce
  into full batches); a failed batch falls back to the per-job retry path.
  Default 1 = legacy behavior.

- **Model-aware semantic leg + `reindexEmbeddings`.** `querySimilarEmbeddings`
  now takes the model name and compares only rows stored by the same model
  (two models can share a dimensionality — dims equality alone mixed
  incompatible vectors silently). `memos.reindexEmbeddings({ purgeStale })`
  re-embeds the store under the current provider, batched through
  `embedDocuments`, with `getEmbeddingModelCounts()`/`deleteEmbeddingsByModel()`
  on the storage adapter and a `memos reindex-embeddings [--purge-stale]` CLI
  command.

- **`MemOSConfig.fusion`** — `fuseResults()` options (RRF K, keyword/semantic
  weights, trust floor, confidence strength) are now configurable per
  instance instead of hardcoded at the only `hybridSearch` call site;
  `FusionOptions` moved to `types.ts` (re-exported from `retrieval.ts`).

- **Expansion legs (opt-in).** `SearchFilter.sessionExpansion` (declared but
  dead since introduction) is now implemented: top-5 fused results pull in
  their `metadata.sessionId`/`instanceId` siblings at 0.85^k of the seed
  score (max 10). `experimental.graphExpansion` follows graph edges from the
  top-3 seeds (max 5 neighbours, `scores.graph` breakdown). Both are OFF by
  default; on LoCoMo session expansion HURTS (same-session distractors
  flood top-10: Hit@10 68.2% → 64.9%) — treat as a LongMemEval-shaped lever.

- **Semantic-fusion threshold floor.** The hybrid semantic leg previously ran
  at threshold 0, letting cosine-0 (unrelated) memories vote in RRF and
  occupy candidate slots. Now floored at 0.05.

- **`embeddings.embedText: "content" | "summary+content"`** — what gets
  embedded at store time is now a choice. A/B on LoCoMo: content-only is
  WORSE (Hit@10 68.2% → 62.3%); the extractive summary adds real signal.
  Default unchanged.

- **`ftsOperator` honored.** `"OR"` forces the recall-first keyword query;
  `"AUTO"` keeps the historical AND-then-OR-on-empty behavior (the docstring
  previously described an unimplemented merge; docs now match code).

- **Fixed: search-cache key covered only 6 of ~15 filter fields.** Two
  searches differing by `type`, `metadata`, `source`, `minTrustScore`,
  `validAt`, or `offset` collided for the 5s TTL (offset pagination returned
  page one). The key is now a stable sorted-keys serialization of the full
  filter.

- **Fixed: FTS keyword leg ignored `type`/importance filters.**
  `search({ query, type })` leaked keyword hits of any type into hybrid
  results (the structured branch already filtered them); `n.type` /
  `n.importance` now join the FTS WHERE clause.

- **Python server bridge honors `MEMOS_EMBEDDING_*` env vars**
  (`_BRIDGE_SCRIPT` constructed `new MemOS({ dbPath })` and dropped every
  embedding setting — the "Python server" always ran the hash embedder).
  Adds `_PROVIDER/_MODEL/_BASE_URL/_API_KEY/_DIMENSIONS/_QUERY_PREFIX/
  _DOCUMENT_PREFIX/_BATCH_SIZE`.

- **Benchmark harness: shared retrieval-ablation flags.** All bench scripts
  accept `--query-prefix/--document-prefix` (env `EMBEDDING_QUERY_PREFIX`/
  `EMBEDDING_DOCUMENT_PREFIX`) plus `--keyword-weight/--semantic-weight/
  --rrf-k/--trust-floor/--confidence-weight-strength/--embed-text/
  --fts-operator/--session-expansion/--graph-expansion`. Applied settings are
  recorded in the result JSON (`metadata.retrieval`,
  `metadata.embedding.queryPrefix/documentPrefix`). LoCoMo with
  LFM2.5-Embedding-350M via llama.cpp (convs 0–1, 302 questions, 0.9/0.1,
  prefixes): Hit@10 68.9% / EvRec@10 63.7% / AllEv@10 58.9% / MRR 0.469 /
  nDCG@10 0.496 (hash baseline on the same slice: 62.6% / 52.5%); synthetic
  quality harness with the same model: recall@10 100%, MRR 0.934.


### Fixed — benchmark correctness (Priority 1)

- **LoCoMo no-API benchmark now scores by direct evidence-ID matching.** `scripts/bench-locomo-noapi.ts` previously decided "evidence found" with a fuzzy term-overlap heuristic (≥2 shared words, or speaker prefix + 1 word), which over-counted: on conversations 0–1 (304 questions, top-10) the fuzzy rule passes 96.7% while honest evidence-ID matching yields Hit@10 62.6% / micro evidence-recall 52.5%. Ingestion now preserves each utterance's official `dia_id` (the exact value `qa.evidence` references) in memory metadata, and scoring compares retrieved `dia_id`s directly against `qa.evidence`. The legacy fuzzy rule is kept **only as a labeled diagnostic** (`diagnostics.fuzzyOverlapRate`) so the two conventions can be compared — it is never reported as evidence recall.
- **Correct LoCoMo category mapping.** Both LoCoMo benchmark scripts mapped categories 1↔4 backwards (1→"single-hop", 4→"multi-hop"). The official evaluation code (`task_eval/evaluation.py`) and the dataset's own evidence distribution (276/282 cat-1 questions carry 2+ evidence IDs; 795/841 cat-4 questions exactly 1) confirm: **1 = multi-hop, 4 = single-hop**. Per-category scores published under the old labels were attached to the wrong questions.
- **Full deterministic retrieval metrics.** New shared metrics module (`scripts/lib/bench-metrics.ts`): Hit@K, Evidence Recall@K (per-question mean + pooled micro), All-Evidence Recall@K (a multi-evidence question counts only when EVERY evidence item is retrieved), Precision@K (mean + micro), MRR, nDCG@K (binary gains), per-category macro rows, and nearest-rank p50/p95 latency. Questions with empty evidence lists (LoCoMo has 4, all category 3) are excluded from recall aggregates and never count as successes.
- **Embedding fallback is now visible — and optionally fatal.** `FastEmbedEmbeddingProvider` silently served a deterministic local feature hash whenever the transformers package failed to load; benchmark runs configured for `fastembed` (including the committed `bench-locomo-results.json`, produced with no transformers installed) were unknowingly scoring the hash baseline. Providers now expose `getRuntimeInfo()` (`EmbeddingRuntimeInfo`: requested/resolved provider + model, dimensions requested/observed, fallback flag + reason), benchmarks print a warning when the fallback is active, and `--fail-on-embedding-fallback` terminates with exit code 1 instead. Default SDK behavior (resilient fallback) is unchanged.
- **LongMemEval ingestion: session timestamps.** `scripts/bench-longmemeval.ts` previously stamped every haystack session with the QUESTION date. Sessions now store their own `haystack_dates[i]` timestamp plus `sessionId`, chronological position, `questionDate`, and benchmark instance id; retrieval-only scoring matches retrieved `sessionId`s against the official `answer_session_ids` (`--retrieve-only`, no API key).
- **Separate result files.** The LoCoMo LLM-judge bench, LoCoMo retrieval-only bench, and LongMemEval bench previously all overwrote `scripts/bench-locomo-results.json`. They now write `bench-locomo-llmjudge-results.json`, `bench-locomo-noapi-results.json`, and `bench-longmemeval-results.json` respectively.
- **Reproducibility metadata (v2 schema).** Every benchmark result JSON records: schema version, timestamp, git commit SHA + dirty-tree flag, dataset name/path/SHA-256, provider kind, resolved provider/model, fallback status + reason, dimensions, Node version, OS, benchmark duration, and p50/p95 latency.
- **Shared provider loader for benchmarks.** `scripts/lib/bench-common.ts`: all benchmark scripts accept `--provider=local-hash|fastembed|ollama|openai-compatible|voyage|cohere`, `--model=`, `--dimensions=`, `--base-url=`, `--api-key=` (CLI > `EMBEDDING_*` env vars > default), and throw on unknown providers instead of substituting. `docs/benchmark-comparison.md` documented an `EMBEDDING_PROVIDER=voyage` env command that `bench-quality.ts` never read — the documented commands now actually work.
- **Benchmark scripts are now typechecked.** `tsconfig.scripts.json` + `npm run typecheck:scripts` cover the benchmark scripts (they were previously outside `tsconfig.json`, which let a nonexistent `embeddingQueue.batchSize` option and an `unknown`-typed timestamp flow silently). Two latent type errors fixed as a result.
- **`bench-locomo.ts` output bugs:** literal `\n` strings printed instead of newlines in two places; adversarial category (5) was computed but never reported.

### Added

- `EmbeddingRuntimeInfo` type + optional `EmbeddingProvider.getRuntimeInfo()` (exported from the package root) so any caller can verify which embedding backend actually loaded.
- `__tests__/bench-metrics.test.ts` (21 tests): direct evidence-ID matching, multi-evidence partial retrieval, K-window effects, no-relevant and empty-evidence handling, duplicate-result dedup, macro/micro aggregation, latency percentiles — all hand-computed expectations.
- `__tests__/bench-common.test.ts` (16 tests): provider arg parsing (CLI > env), unknown-provider rejection, strict-mode fallback termination (injectable exit hook), dataset hashing, metadata assembly.
- `npm run typecheck:scripts` and `npm run bench:longmemeval:retrieve` script entries.

### Changed

- **MCP server upgraded to the 2026-07-28 protocol revision.** The hand-rolled stdio JSON-RPC server (which declared the two-revisions-stale `2024-11-05` protocol) is replaced by the official `@modelcontextprotocol/server` v2 SDK. The server now: speaks the modern 2026-07-28 stateless core (`server/discover`, per-request `_meta` envelope with `io.modelcontextprotocol/protocolVersion` + `io.modelcontextprotocol/clientCapabilities`); keeps full backward compatibility with legacy 2025-era clients via the `initialize` handshake (dual-era `serveStdio`); declares `outputSchema` on all 6 tools (Zod schemas matching the actual `structuredContent` shapes — a spec requirement since 2025-06-18 that was previously violated); emits `ttlMs`/`cacheScope` cache hints on `tools/list` and `server/discover` results; and reports the real package version (read from `package.json` at runtime via `getSdkVersion()`) instead of the stale hardcoded `1.5.0-beta.1`. New protocol test suite: `__tests__/mcp-protocol.test.ts` (12 tests covering discovery, tools/list with outputSchema + cache hints, end-to-end tool calls, unsupported-version error `-32022`, and legacy handshake fallback). Docs corrected: README/ARCHITECTURE.md/llms.txt no longer claim an HTTP/SSE MCP transport (stdio is the only shipped transport; HTTP is deferred).

- **Dependency security bumps.** `better-sqlite3` ^12.11.1 → ^13.0.3 (Node-API migration, SQLite 3.53.4; full test suite passes on Windows prebuilds). `@xenova/transformers` (abandoned May 2024) is superseded: `FastEmbedEmbeddingProvider` now tries `@huggingface/transformers` (v4.2.0, compatible `pipeline()` API) first and falls back to `@xenova/transformers`; both are declared as optional peer dependencies. Website: `@types/react` ^18 → ^19 and `@types/react-dom` ^19 added to match react 19.2.8 (typecheck passes).

### Added

- **`getSdkVersion()`** (`src/version.ts`) — reads the package version from `package.json` at runtime; used by the MCP `serverInfo.version` and the CLI backup manifest so version strings can never go stale again.

- **Summary elision in context packs (−6% JSON wire size on restating summaries, zero information loss).** `buildContextPack()` now drops a pack item's `summary` when it merely restates the item's own content: either it costs ≥ half as many tokens as the content (`summaryTokens ≥ 0.5 × contentTokens`) or its token-set Jaccard similarity with the content reaches 0.45 (the extractive "first sentence restated" case sits at ~0.4–0.5; genuinely condensed summaries land far below and survive — covered by a dedicated no-regression test). The full content always stays, so nothing is dropped from the wire except a lossy duplicate. Measured on the deterministic A/B harness (`scripts/bench-token-savings-ab.ts`, git-worktree-isolated): scenario with auto-generated restating summaries → JSON wire 11,062 → **10,414 bytes (−5.9%)** with identical items-in-pack (31); scenario with genuinely compact summaries → byte-identical output (8/8 summaries kept, 0-byte delta), confirming elision only fires where it should. Note for consumers: toon-compact packs never serialized summaries, so their wire size is unchanged by design — the savings land on the JSON path and in `tokensSaved` accounting.

- **Opt-in semantic dedup (`contextPack({ semanticDedup: true })` / `buildContextPack({ embeddings })`).** Lexical dedup (token-set Jaccard) misses paraphrased duplicates that share no vocabulary. When enabled, candidates whose stored embedding has cosine similarity ≥ 0.90 (`semanticDedupThreshold`) with an already-selected item are dropped; the higher-scored item always survives (candidates stream in descending score order). Vectors are looked up from storage filtered to the candidate set — zero new embedding compute. Off by default; without vectors (or for items lacking one) behavior is unchanged.

### Changed

- **`buildContextPack` tokenization halved (perf).** Each item's packed content/summary token counts are now computed once and reused between budgeting, debloat-savings accounting, and summary elision — previously the packed forms were tokenized twice per item (up to 6 `tokenCounter` calls per item worst case, now ≤ 4). No output change.

- **Compact TOON v2 wire format — 14.3% fewer tokens than v1 on identical data.** The compact serializer (`searchResultsToToonCompact()` / `packToToonCompact()`) gained three lossless encodings, verified by round-trip tests: (1) **ID packing** — dashed UUIDs (what `generateId()` actually produces) are re-packed to base64url under a `~` marker, 36 chars → 23; other hex shapes pack too, foreign IDs and bare 32-hex pass through untouched, and v2 IDs round-trip verbatim (the legacy `mem_` prefix restore now applies only when decoding v1 strings). (2) **Delta timestamps** — rows carry offsets from a header epoch anchor (`# memos.search.v2|e=<minEpoch>`), so the common case stores 5-6 chars instead of a 10-char absolute epoch. (3) **Tag dictionary** — a header `t=a,b,c` list with per-row numeric indices, emitted only when the dictionary is a net character win and never for all-digit tags (which would be ambiguous with indices on decode). On the format benchmark with production-shaped UUID fixtures: search results 77.7% savings vs JSON (was 77.6%), context packs 70.4% (was 70.3%), improvement over verbose TOON 19.3% → 22.7%; a direct v1-code-vs-v2-code comparison on identical realistic data measures 217 → 186 tokens (−14.3%). `parseToonCompact()` still decodes old v1 strings unchanged. Retrieval quality is untouched by construction (serialization runs after retrieval): recall@5/@10 and MRR are byte-identical to the previous run. New pinned coverage in `__tests__/toon-compact.test.ts` (11 tests); `encodeCompactId()`/`decodeCompactId()` are exported for consumers.

### Added

- **Evidence-learning store path (`store({ evidenceLearning: true })`)** — the confidence state machine (`src/confidence-machine.ts`) was exported but never called by any hot path. It is now wired into `store()` as an opt-in write mode: content that genuinely confirms an existing memory (pair similarity ≥ 0.85) reinforces it — confidence ↑, evidenceCount ↑, no duplicate node written; content that contradicts it (low similarity + negation signal + shared subject) supersedes the old version (marked historical via `supersede()`) and writes the replacement. Default remains append-always, matching the `dedupe()`/`consolidate()` contract. Emits new `memory:reinforced` / `memory:superseded` events. Covered by 6 dedicated tests (`__tests__/evidence-learning.test.ts`). Reinforcing instead of duplicating keeps stores smaller and context packs leaner over time.
- **Confidence-aware ranking in fusion** — `fuseResults()` now folds in the previously orphaned `confidenceWeight()`: memories that have been repeatedly reinforced rank slightly above equally-relevant but contradicted/superseded ones, and anything below the confidence floor is heavily demoted. Gentle by default (`confidenceWeightStrength: 0.35`, tunable; `0` restores pure RRF scores exactly).
- **Recency tie-break in fusion** — candidates whose fused scores are exactly tied (within float noise, `RECENCY_EPSILON = 1e-9`) are ordered newest-first with an exponential half-life decay (default 30 days, `recencyHalfLifeMs`, injectable `nowMs` for determinism). Genuine rank separation (~2e-4 per RRF step) is three orders of magnitude above the tie window and can never be overridden.
- **Hot-path benchmark harness (`scripts/bench-hotpath.ts`)** — measures the embedding leg, FTS keyword leg, full hybrid search, and end-to-end `contextPack()` latency plus pack token footprint at configurable store counts (`npx tsx scripts/bench-hotpath.ts --nodes=1000 --iters=30`). Committed so ingestion/query regressions are reproducible this time.
- **Retrieval fusion module (`src/retrieval.ts`)** — the Reciprocal Rank Fusion logic previously inlined in `MemOS.hybridSearch()` is now a pure, dependency-free `fuseResults()` function with tunable weights (`rrfK`, `keywordWeight`, `semanticWeight`, `trustFloor`), exported from the package entry point and covered by 10 dedicated unit tests (`__tests__/retrieval.test.ts`). First step of breaking up the `memory.ts` god class.
- **Synonym lexicon expansion** — `LocalHashEmbeddingProvider` now covers exercise/fitness, reading/books/authors, travel, work, relationships, health, transport, hobbies, instruments, pets, and food vocabulary. On the synthetic quality harness, the shipped local provider now reaches **recall@10 100% / MRR 0.868** (up from 89.5% / 0.754 on the naive hash baseline) — the two long-standing paraphrase misses ("exercise routine", "book author preferences") are closed without any external embedding model.
- **`npm run bench:quality:local`** — runs the quality harness on the shipped `LocalHashEmbeddingProvider` (`--provider=local` flag) instead of the naive `bench-hash` baseline, so the benchmark measures what users get out of the box.

### Changed

- **Auto-link edge cap (ingestion 12.7× faster on repetitive corpora).** `GraphEngine.autoLink()` created every above-threshold edge with no limit — a corpus of similar memories converged to a complete graph K_N (measured: 100 similar nodes → 4,950 edges; 2,000 nodes → ~2M edge writes). The cap now keeps the 16 strongest links per node (`DEFAULT_AUTO_LINK_CAP`, pass `0` for legacy uncapped behavior), preserving cluster structure while making bulk ingestion near-linear. Measured apples-to-apples (same machine, git-worktree-isolated baseline): **1,000 default-config stores took 64.7 s before → 5.1 s after (64.7 ms/store → 5.1 ms/store)**; with linking disabled both trees take 0.3 s (no regression).
- **Lazy hydration top-K in `querySimilarEmbeddings`.** The semantic leg scored every stored vector but also fully hydrated every matching row (JSON.parse of metadata + tags + timestamps), then discarded all but `limit`. Node hydration now happens only for the top-K survivors: O(limit) JSON parses per query instead of O(N). Measured semantic-leg p50 at 1,000 nodes: 27.3 ms → **6.3 ms**. Results are byte-identical (same scoring, same ordering).
- **Prepared-statement caching for search paths.** `queryNodes()` re-prepared its FTS and structured SQL on every call despite the existing statement cache. Both paths now cache by built SQL text (the key includes the WHERE clause since filter combinations vary it).
- **`updateNode` persists evidence state.** `saveNode` writes node-level `confidence`/`evidenceCount` into the metadata JSON blob, but `updateNode` did not — reinforcement updates were silently dropped on reload. Fixed by syncing both fields into the persisted metadata.
- **`better-sqlite3` v13 evaluated and rejected — kept at 12.11.1.** v13.0.3 was installed and verified locally (bundled prebuilds, no install scripts, all tests green), but it raises the minimum Node to **>=22**, which breaks this repo's `engines: >=18` contract and the Debian CI smoke test (Debian trixie ships Node 20.19.2 — the v13 binary segfaults on it, exit 139). Reverted to 12.11.1, which supports Node 20–26. The Dependabot major-bump ignore rule stays in place for future majors.

### Fixed

- **`classifyEvidence` dead code** — the contradiction check computed a `contradicts` variable that was never read (and required the signal in BOTH texts); removed the dead path. Behavior is unchanged: contradiction is detected when the new content carries a signal and similarity is low.
- **`buildContextPack` dead options** — `format` and `includeSchemaHeader` were declared in `BuildContextPackOptions`, documented, and silently ignored (serialization is handled by `serializeContextPack`). Removed from the interface so the API no longer advertises no-ops.
- **`MemOS.contextPack()` no-op ternary** — `opts.namespace ?? (this.experimental.namespaces ? "default" : "default")` collapsed to `opts.namespace ?? "default"`.
- **Quality bench harness** — replaced a leftover `"hobby" === "hobby" ? ... : ...` category hack (`as never` cast) with the literal category it always produced.

### Added

- **Website: Discord community wired in** — the Support page now embeds the live Context Core Discord server widget (server ID `1486822260332298485`) with a "Join the server" button, and the landing-page footer links to the permanent invite. Replaces the previous placeholder guild ID and dead invite link.
- **Website: SEO + sharing infrastructure** — SVG favicon (`app/icon.svg`), 1200×630 OpenGraph image (`public/og-image.png`, generated by `website/scripts/gen-og-image.js`), `sitemap.xml`, `robots.txt`, custom 404 page, per-page titles/descriptions via a `%s — ContextCore` title template, and a mobile navigation menu.
- **Website: `/docs/architecture` page** — on-site architecture guide for MemOS with an SVG layer diagram, the hybrid retrieval pipeline (FTS5 + semantic + RRF fusion), context-pack build steps, and the module map. Linked from the docs hub.
- **Website: Guardian page rewritten** — replaces the stale "coming soon" placeholder with the real feature set (Semantic Folding, VCM Sharding, Retain Pre-Filter, Tool Gating, Prompt Caching, MemOS memory injection, Privacy Shield, budget enforcement), the six-stage optimization pipeline, and a quick start.
- **Website: neutral blog title** — the BEAM-1M post title no longer uses competitor framing.

### Changed

- **`ARCHITECTURE.md` refreshed** — rewritten to match the current source: adds the MCP transport, hybrid retrieval pipeline with RRF fusion, context packs / TOON serialization, the confidence state machine, the embedding queue, temporal validity, trust scoring, and the full module-boundary table.

### Security

- **Removed vendored LOCOMO `requirements.txt`** — `scripts/dataset/locomo/requirements.txt` was a frozen conda environment export from the upstream [snap-research/locomo](https://github.com/snap-research/locomo) clone (Python 3.9, torch 2.0.1, gradio 3.24.1, transformers 4.35.0, ~300 pinned packages from 2023). Dependabot flagged 312 open pip vulnerability alerts against it. The file is an environment spec for the upstream paper's evaluation code, not a dependency of this project — the memos benchmarks (`bench-locomo.ts`, `bench-locomo-noapi.ts`) only read `scripts/dataset/locomo/data/locomo10.json` and never install or execute the vendored Python environment. Deleting the manifest clears all 312 alerts; the dataset and vendored reference code are unchanged, and anyone needing the upstream environment can recreate it from the original repository.

### Dependencies Updated

- `@swc/core` 1.15.46 → 1.16.0 (latest)
- `@types/better-sqlite3` 7.6.13 → 9.6.0 (latest)
- `@types/node` 26.1.2 → 26.2.0 (latest)
- `oxlint` 1.76.0 → 1.78.0 (latest)
- `tsx` 4.23.1 → 4.23.12 (latest)
- `better-sqlite3` kept at `^12.11.1` (ignored v13 major bump per Dependabot config — breaking native-build changes)

### Added

- **Temporal validity** — `validFrom` / `validTo` fields on `MemoryNode`, `memos.setValidity()`, `memos.searchTemporal()`, `memos.supersede()`. Memories with `validTo` in the past are "historical" — excluded from default search, queryable via `searchTemporal(query, atTime)`. `temporal_precedes` edge relation for linking superseded memories to their replacements.
- **Trust scoring & provenance** — `source` (`user_input` | `agent_inferred` | `external_data` | `system`) and `trustScore` [0,1] fields on `MemoryNode`. `memos.trust()`, `memos.setTrust()`, `memos.adjustTrust()`. Search filters: `source`, `minTrustScore`, `sortBy: "trustScore"`. Trust-weighted hybrid search fusion (0.7–1.0 multiplier).
- **Fact extraction** — `memos.extractFacts(messages, opts)` — rule-based local-first extractor that identifies preferences, entities, context, and facts from conversation messages. Optional `autoStore` with confidence threshold and embedding-based dedup.
- **Diagnostics** — `memos.diagnostics()` — comprehensive health report with counts by source/type/namespace, temporal stats, embedding coverage, storage capabilities, and DB file size.
- **CLI commands** — `set-validity`, `search-temporal`, `trust`, `set-trust`, `extract-facts`, `diagnostics`, `supersede`, `trio`.
- **`memos trio` command** — compose the full AI Trio from a single entrypoint: prints the MemOS + LLM-Guardian + Universal-MCP-Toolkit boot plan, or with `--up` locates the sibling repos and launches Guardian (with `MEMOS_NAMESPACE`/`MEMOS_STORAGE_PATH` wired) and UMT alongside this MemOS instance.
- **MCP tools** — `memos_set_validity`, `memos_search_temporal`, `memos_set_trust`, `memos_extract_facts`, `memos_diagnostics`.
- **REST endpoints** — `PATCH /mem/{id}/validity`, `POST /search-temporal`, `POST /mem/{id}/supersede`, `GET|PATCH /mem/{id}/trust`, `POST /extract-facts`, `GET /diagnostics`.
- **OpenAI SDK adapter** — `adapters/openai.ts` — first-class MemOS integration for OpenAI SDK with `addMessages`, `searchMemories`, `getMemoryContext`.
- **Anthropic SDK adapter** — `adapters/anthropic.ts` — same pattern for the Anthropic SDK.

### Performance

- **FTS5 query tokenization fix** — `queryNodes()` previously wrapped the entire query in double quotes, turning every natural-language search into a phrase match that requires the exact question text to appear verbatim in stored content. Since that never happens, the keyword leg of hybrid search silently returned zero results for every query. Queries are now tokenized into individually quoted terms with function-word removal (`buildFtsTerms`), matched AND-first for precision with an automatic OR fallback when nothing matches all terms. The FTS5 table also uses the `porter unicode61` tokenizer so word variants match ("live" finds "lives", "start" finds "started").
- **Reciprocal Rank Fusion (RRF) for hybrid search** — `hybridSearch()` now fuses the keyword and semantic result lists by rank (`weight / (60 + rank)`, keyword 0.8 / semantic 0.2) instead of weighted raw-score summation. RRF makes the two signals directly comparable despite living on different scales (bm25 rank vs cosine similarity) and is robust to score outliers. Trust weighting (0.7–1.0 multiplier) is applied after fusion. Retrieval-quality benchmark: recall@10 78.9% → 89.5%, MRR 0.309 → 0.754 (synthetic LoCoMo-shaped harness, deterministic hash provider — the gain comes from the retrieval engine alone, not a stronger embedding model).
- **Parallel hybrid search** — keyword (FTS5) and semantic (embedding) retrieval now run concurrently via `Promise.all`, halving the p50 latency of `search()` when both providers are configured.
- **Trust-weighted score fusion** — hybrid search now applies a gentle trust multiplier (0.7–1.0) to the merged score, so high-trust memories rank above low-trust ones for the same relevance. Matches Mem0's multi-signal retrieval approach without requiring an LLM call.
- **Batch edge insertion** — `saveEdgesBatch()` on `StorageAdapter` wraps multiple edge INSERTs in a single SQLite transaction. Auto-linking now uses batch saves, ~10x faster for stores with 10+ auto-linked edges.
- **Prepared statement caching** — `saveNode`, `getNode`, `peekNode`, and `saveEdge` now use a `Map`-backed statement cache, avoiding JS-level `Statement` object recreation on every call.

### Changed

- Default search now excludes historical (superseded) memories. Use `includeHistorical: true` to include them, or `validAt: <timestamp>` for point-in-time queries.
- `MemoryNode` interface extended with `validFrom`, `validTo`, `source`, `trustScore`.
- `CreateMemoryInput` and `UpdateMemoryInput` extended with temporal and trust fields.
- `EdgeRelation` extended with `temporal_precedes`.
- `SearchFilter` extended with `source`, `minTrustScore`, `includeHistorical`, `validAt`, and `sortBy: "trustScore"`.
- New events: `trust:changed`, `validity:changed`, `facts:extracted`.
- SQLite schema: new columns `valid_from`, `valid_to`, `source`, `trust_score` with migration-safe `ALTER TABLE` and new indexes for temporal/trust queries.
- **Linter: ESLint → Oxlint (permanent)** — `npm run lint` now runs Oxlint (with `oxlint-tsgolint` for type-aware rules) mirroring the previous ESLint rule set (see `.oxlintrc.json`). Config runs in fast non-type-aware mode (all 7 rules are syntactic), so `oxlint src --quiet` finishes in ~12ms on 16 files. Oxlint supports TypeScript 7 natively (uses its own parser, not the TypeScript compiler), so there's no need to wait for `typescript-eslint` TS 7.1 support. Oxlint is actively maintained by the Oxc project (same team as SWC) and is the permanent linter choice.

### Performance

- **TOON format for search results** — `memos.searchToon()` returns a compact pipe-delimited string instead of the full JSON array of `ScoredMemory` objects. **53.5% token reduction on real search results** (3,451 → 1,604 tokens for 20-result responses). Exported as `searchResultsToToon` from `@mem-os/sdk`.
- **Prepared statement cache** — `better-sqlite3` already caches prepared statements internally. Measured at 0.03ms per prepare() call, no significant additional gain from JS-level caching.

### Fixed

- **CI test suite now runs under TypeScript 7** — replaced the `ts-jest` transform with `@swc/jest` in `jest.config.js`. `ts-jest@29` peer-depends on `typescript <7` and crashed loading the tsconfig under the repo's TypeScript 7.0.2, so every test suite failed to start and the CI `Test` step went red. `@swc/jest` is TS-version-agnostic; type-checking is still enforced by `tsc --noEmit` / `npm run build` in CI.
- **`diagnostics()` historical-node count** — a node is now counted as historical when `validTo <= now` (was `< now`). `supersede()` sets `validTo = now`, so a freshly-superseded node was previously never reported as historical, inconsistent with the documented behavior and with the search layer (which already treats `validTo === now` as historical).
- **CI hardening against toolchain drift** — the native-deps smoke matrix compiles `better-sqlite3` directly with `node-gyp` so it builds regardless of npm's native-install-script policy.

### CI

- **CI minute optimization** — dropped Node 20 from the TypeScript matrix (EOL Apr 2025), reduced the distro Docker smoke from 6 to 3 images (Fedora/Debian/Arch covering all package-manager families), reduced Python from 5 to 3 versions (3.12 LTS, 3.13, 3.14), and removed the redundant semantic-search-cross-os job (now covered by the TypeScript matrix). The rolling Node job was also removed — it was `continue-on-error` and consumed minutes without blocking releases. These changes cut the total job count from ~28 to ~15 per run while preserving OS and LTS coverage.
- **Python test matrix** — reduced from 5 versions (3.10–3.14) to 3 (3.12 LTS, 3.13, 3.14) to save CI minutes.
- **Dependabot ignore rules** — added `ignore` entry for `better-sqlite3` major version bumps (v13 has breaking native-build changes). `oxlint-tsgolint` is now updated to latest (7.0.2001).
- **Debian (trixie, latest stable) added to the native-deps matrix** — alongside Fedora, Arch, and openSUSE, so the SQLite native build is exercised on Debian's current stable release.

### Changed — packaging

- **PyPI distribution name** — `mem-os-sdk` could not be created: PyPI's confusable-name check flags it as too similar to the pre-existing `memos-sdk` project (the comparison is punctuation-insensitive, so `mem-os-sdk` and `memos-sdk` read as the same name). The first PyPI release therefore ships as **`mem-os-python`** (`pip install mem-os-python`). The npm distribution stays `@mem-os/sdk` and the Python import name stays `memos`.

## [1.6.26] - 2026-06-17

Stable v1.6.26 release. Adds the background embedding queue, HTTP+SSE MCP transport, three new embedding providers, memory consolidation, the CLI REPL, cross-OS perf hardening, AI Trio context packs, MCP 2025-06-18 compliance, and a retrieval-quality benchmark.

### Added

- **Background embedding queue** — `EmbeddingQueue` in `src/embedding-queue.ts`. Bounded concurrency, exponential backoff retries, backpressure on `maxQueueSize`, lifecycle events, per-job status. `store()` and `update()` now return immediately instead of blocking on remote embedding APIs.
- **Public queue API** — `memos.flushEmbeddings()`, `memos.embeddingStatus()`, and `memos.embeddingStatus(nodeId)`. CLI mirrors: `memos flush-embeddings` and `memos embedding-status`.
- **New queue events** — `embedding:queued`, `embedding:started`, `embedding:complete`, `embedding:failed`, `embedding:retry`. Existing listeners continue to work.
- **`memos.contextPack()` SDK method** — implements the `ai.trio.memos.context-pack.v1` contract documented in `docs/ai-trio-contracts.md`. Sorted by descending relevance, plain-text content, `trust`/`source`/`tags`/`updatedAt` preserved per item, score reproducible for the same query + provider + model + database.
- **MCP 2025-06-18** — protocolVersion bumped from `2024-11-05` to `2025-06-18`. `serverInfo.version` now read from `package.json` at startup so the wire value is never stale.
- **MCP tool additions** — `memos_context_pack`, `memos_flush_embeddings`, `memos_embedding_status`. The 2025-06-18 `notifications/cancelled` handler is now wired (no-op for now, but spec-compliant).
- **MCP bug fix** — `memos_store` was silently dropping `metadata`, `importance`, and `summary`. All three are now preserved end-to-end.
- **REST endpoints** — `POST /api/mem/context-pack`, `GET /api/mem/embedding-status`, `POST /api/mem/flush-embeddings`.
- **MCP server card** — `GET /.well-known/mcp-server.json` returns the discovery document the `@universal-mcp-toolkit/core` runtime and other MCP-aware hosts expect.
- **CLI** — `memos context-pack <query> [--budget N] [--namespace NS] [--json]` for inspecting AI Trio context packs from the shell.
- **Storage adapter contract** — `peekNode?(id)` and `evictLeastImportant?()` on `StorageAdapter`. SQLite implements both; custom adapters can opt in.
- **Hermes-style retain pre-filter** (`src/retain-filter.ts`) — scores candidate memories on length (`MIN_LENGTH=15`), signal density, action/preference verbs, and novelty against existing content; skips anything below `RETAIN_THRESHOLD` (0.3) before the write. Exports `scoreRetain()`, `shouldRetain()`, `decideRetain()`, `setRetainClassifier()`, plus `RetainInput` / `RetainDecision` types. `store()` honors an opt-in `filterRetain: true` on `CreateMemoryInput` and throws a typed `MemorySkippedError` when the gate drops the memory, so callers can distinguish a skip from a real failure. Mirrors the same technique llm-guardian uses on its read path — the AI Trio now applies consistent quality gating on both ends.

### Changed

- SQLite embedding vectors are stored as compact binary blobs with legacy JSON-vector read compatibility for older local databases.
- Search and semantic search now share namespace, tag, type, importance, limit, and offset filters consistently.
- Embedding backfill now skips fresh persisted vectors on restart and only refreshes when model metadata or node freshness requires it.
- OpenAI-compatible embedding endpoints no longer require fake API keys, so local runtimes such as LM Studio can be used directly.
- Tooling was refreshed to current stable npm dependencies, including Jest 30, TypeScript 6, ESLint 10 flat config, and `better-sqlite3` 12, with Windows-compatible lint/test commands.
- The Python REST bridge now uses request-id demuxing and writes its generated bridge script into temp storage instead of source or package directories.
- **Per-user bridge script dir** — the inline Node bridge no longer lives at the shared `/tmp/memos-bridge/`; it's now `/tmp/memos-bridge-<user>/`, so multi-user hosts don't stomp on each other.
- **REST version pulled from package.json** — `app.version`, `/health`, and `/.well-known/mcp-server.json` all read the live `package.json` (with `MEMOS_VERSION` env override) instead of a hardcoded `1.5.0`.

### Performance

- **Eviction is now a single SQL statement** — `evictLeastImportant()` does `SELECT id … ORDER BY importance ASC, last_accessed ASC, created_at ASC LIMIT 1` and `DELETE` in one shot. The old code loaded the full table into memory and sorted it on every eviction.
- **`peekNode` for non-retrieval reads** — `tag`/`untag`/`setTTL`/`clearTTL` no longer hit the side-effecting `getNode` (which wrote access stats on every read). Skips the read-modify-write write amplification that distorted LRU eviction.
- **`autoLink` bag cache** — bag-of-words tokenization is memoized per `MemoryNode` in a `WeakMap`. Every existing node's tokens are computed once, not on every `store()` call.
- **Inlined cosine in `autoLink`** — the small-over-large intersection loop avoids an unnecessary `Math.sqrt` per candidate.

### Fixed

- REST `update` calls now bridge correctly to the TypeScript MemOS engine.
- TTL updates now synchronize storage and the in-memory graph.
- Manual link creation now rolls back in-memory graph state if SQLite persistence fails.
- Metadata filters are implemented for SQLite keyword, structured, and embedding queries.
- CrewAI `MemOSTool` now initializes correctly when `MemOSMemory()` constructs its backing tool.
- **`tag` / `untag` no longer bump access_count** — the side-effecting read was distorting LRU eviction whenever a memory was re-tagged.
- **Temporal boundary in historical-memory exclusion** — the default/exclude-historical SQL filter used `valid_to >= now`, so a memory superseded in the same millisecond as the search (`validTo === now`) was wrongly kept. The FTS and structured paths now use strict `valid_to > now`. `validAt` point-in-time queries intentionally keep the inclusive `>=` boundary. Fixes the flaky `temporal-trust` cases (full suite now 255/255).

### Added (continued)

- **Memory consolidation ("dreaming")** — `memos.dedupe()`, `memos.archive()`, `memos.summarizeCluster()`, and `memos.consolidate()` as a single entry point. All accept `dryRun` for safe previewing. Greedy single-linkage clustering over embeddings; archived memories move to the `archived` namespace (not deleted) and can be restored. Emits a new event: `consolidation:complete`.
- **HTTP+SSE MCP transport** — `startMcpHttpServer(memos, options)` plus `memos mcp --http [--port N] [--host H]`. Two endpoints: `GET /mcp/sse` opens the stream and advertises `POST /mcp/messages`. Same wire protocol as `@universal-mcp-toolkit/core` and web-based MCP hosts.
- **Three new embedding providers** — `VoyageAIEmbeddingProvider` (voyage-3, 1024-d), `CohereEmbeddingProvider` (embed-english-v3.0, 1024-d), and `FastEmbedEmbeddingProvider` (BAAI/bge-small-en-v1.5, 384-d). The FastEmbed provider lazy-loads `@xenova/transformers` and falls back to a deterministic local hash if the package is not installed. All three are wired through `createEmbeddingProvider({ provider: "voyage" | "cohere" | "fastembed" })`.
- **Interactive CLI shell** — `memos repl` drops into a read-eval-print loop with `store`, `search`, `semantic`, `context-pack`, `flush-embeddings`, `embedding-status`, `graph`, `link`, `tag`, `untag`, `help`, `exit`. Same MemOS instance, no subprocess overhead.
- **Retrieval-quality benchmark** — `npx tsx scripts/bench-quality.ts` (also `npm run bench:quality`). Synthetic LoCoMo-shape dataset: 30 conversation memories, 20 ground-truth queries, recall@5/10 and MRR per category. Writes JSON to `scripts/bench-quality-results.json` and a markdown report to `docs/benchmark-quality.md`.
- **Comparison doc** — `docs/benchmark-comparison.md` puts MemOS's local-hash baseline next to published Zep/Graphiti/Mem0 numbers, with an honest explanation of methodology differences.
- **Tag join table** — `node_tags(node_id, tag)` replaces the JSON-LIKE scan on every tag query. Auto-migrated on next `init()`. Reverses a long-standing O(n) bottleneck into O(log n) B-tree lookups.
- **Access-count debounce** — `SQLiteStorage.getNode()` now buffers access stats in memory and flushes once every 500 ms (or on `close()`). Removes the read-modify-write write amplification that distorted LRU eviction under read-heavy workloads.
- **Cross-OS SQLite pragmas** — `synchronous = NORMAL`, `cache_size = 32 MiB`, `temp_store = MEMORY`, `mmap_size = 256 MiB`. Big wins on macOS and Windows where `fsync` is slow.
- **`.gitattributes`** — locks down LF for source, CRLF for Windows scripts. Drops the `LF will be replaced by CRLF` noise from `git status`.
- **Optional peer type shim** — `src/xenova-transformers.d.ts` lets `tsc --noEmit` succeed without `@xenova/transformers` installed.

### Changed

- `StorageAdapter` interface extended with `peekNode?()`, `evictLeastImportant?()`, `getAllEmbeddings?()`, `setNodeNamespace?()`. SQLite implements all four; custom adapters can opt in.
- `EmbeddingProviderKind` union extended with `"voyage" | "cohere" | "fastembed"`.
- `MemOSEvent` extended with `consolidation:complete` and queue lifecycle events (`embedding:queued`, `embedding:started`, `embedding:complete`, `embedding:failed`, `embedding:retry`).
- The CLI argument parser now scans for the first non-flag positional, so `memos --db x store "y"` and `memos store "y" --db x` both work.
- `store()` now accepts `filterRetain: true` on `CreateMemoryInput` to run the Hermes-style retain gate; a skipped memory throws the new exported `MemorySkippedError`. Plain `store()` is unchanged.
- `src/index.ts` now also exports `MemorySkippedError`, `scoreRetain`, `shouldRetain`, `decideRetain`, `setRetainClassifier`, `RetainInput`, and `RetainDecision`.
- `package.json` — expanded npm-discovery keywords (11→20) and added `sideEffects: false` + `publishConfig` for cleaner npm search ranking and better treeshaking by bundlers.

### Performance

- `evict()` is now a single SQL `SELECT id … ORDER BY importance, last_accessed, created_at LIMIT 1` + `DELETE`. Falls back to the in-memory path for custom adapters that don't implement `evictLeastImportant()`.
- Tag-filtered queries now use an `EXISTS (SELECT 1 FROM node_tags …)` subquery against the B-tree index. The FTS5 JOIN order is flipped (`FROM nodes n INNER JOIN nodes_fts fts`) so the correlated subquery resolves correctly.
- The `EmbeddingQueue` returns immediately from `store()` and `update()`, eliminating remote-embedding round-trips from the write critical path.

## [1.5.0] - 2026-05-28

### Added

#### New Features

- **Import Command** — Restore memories from JSON files or Markdown/Obsidian directories
  - `memos.importMemories({ source, format })` SDK method
  - `memos import <source> [--format json|markdown|obsidian]` CLI command
  - `POST /api/mem/import` REST endpoint
  - Auto-detects format from file extension
  - Supports YAML frontmatter parsing for Markdown files
  - Recreates wikilink edges during Obsidian import

- **CrewAI Adapter** — Persistent memory for CrewAI agents and crews
  - `MemOSTool` class with store/search/retrieve/forget/summarize actions
  - `MemOSMemory` class with `save()`, `search()`, `get_context()` methods
  - Compatible with CrewAI agent `memory=True` parameter
  - Added `crewai` optional dependency to `pyproject.toml`

- **WebSocket API** — Real-time memory event streaming
  - `ws://localhost:7400/ws` endpoint for live event broadcast
  - Events: node:created, node:updated, node:deleted, edge:created, edge:deleted, link:auto, eviction, ttl:expired
  - JSON-RPC notification format for event delivery
  - Ping/pong keepalive support
  - `ConnectionManager` for multi-client broadcasting

- **Expanded Test Coverage** — Grew from 47 to 110 tests
  - SQLiteStorage layer: CRUD, queries, TTL, FTS5, batch operations
  - Import from JSON and Markdown with edge cases
  - LRU eviction with configurable limits
  - Auto-linking with threshold configuration
  - Context injection depth and maxChars limits
  - Graph operations: clusters, neighbours, edges
  - Event system: multiple listeners, off/remove
  - MCP adapter schema validation

#### Stability Fixes

- **FTS5 Query Escaping** — User queries with special characters (quotes, parentheses) no longer throw SQL errors
- **Batch Clear Operation** — `memos.clear()` now uses a single `DELETE` statement instead of N individual deletes
- **Stop Words Optimization** — Moved to module scope to avoid recreating 97-element Set on every call

### Fixed

#### Critical Bugs

- **`updateNode` side-effect** — Previously incremented `access_count` on every update because it called `getNode()` internally. Now uses a direct read without side effects.
- **`retrieve()` false events** — Previously emitted `node:updated` on every read operation. Reads no longer trigger update events.
- **MCP `store()` type safety** — Fixed `content` field being passed in opts where it shouldn't be. Now correctly typed as `Omit<CreateMemoryInput, "content">`.
- **WebSocket disconnect crash** — `ConnectionManager.disconnect()` no longer throws `ValueError` if connection was already removed by broadcast cleanup.

#### Performance Fixes

- **BFS traversal O(n²) → O(n)** — `findClusters()` and `injectContext()` now use index-based queue traversal instead of `Array.shift()` which is O(n) per call on V8.
- **Stop words deduplication** — Consolidated duplicate stop words lists (40 words in memory.ts, 97 words in graph.ts) into a single canonical list at module scope.

#### Edge Cases

- **FTS5 special character handling** — Queries containing `"`, `(`, `)`, `AND`, `OR`, `NOT`, `NEAR`, `:` are now properly escaped for literal search
- **Empty graph operations** — All graph methods now handle empty state gracefully
- **TTL sweep race condition** — Improved consistency between storage sweep and in-memory graph removal

### Changed

- Version bumped from `1.5.0-beta.1` to `1.5.0` (stable)
- PyPI package renamed from `memos` (taken) to `mem-os-sdk` (matches npm scope)
- `StorageAdapter` interface extended with `deleteAllNodes()` method
- `clear()` now uses batch delete instead of per-node deletion
- README updated with import, CrewAI adapter, WebSocket docs, and cross-platform install options
- All version strings updated to `1.5.0` across npm, PyPI, CLI, MCP, and server

## [1.5.0-beta.1] - 2026-03-24

### Added

#### Stable Features

- **Memory TTL / Expiration** (STABLE-1)
  - Optional `ttl` field (seconds) on memory creation
  - `expires_at` stored as Unix timestamp in SQLite
  - Background sweep every 60 seconds, deletes expired nodes and orphaned edges
  - `memos.setTTL(id, seconds)` and `memos.clearTTL(id)` SDK methods
  - `--ttl <seconds>` flag on `memos store` CLI command
  - `PATCH /api/mem/{id}/ttl` and `DELETE /api/mem/{id}/ttl` REST endpoints
  - Python `memos-server backup` and `memos-server restore` CLI subcommands
  - Migration-safe column addition (checks column existence before ALTER TABLE)

- **Custom Memory Tags** (STABLE-2)
  - `tags` field (string array) on MemoryNode, stored as JSON in SQLite
  - `memos.tag(id, tags)`, `memos.untag(id, tags)`, `memos.listByTag(tag)` SDK methods
  - Tags filter on `search()` and `retrieve()` with AND logic
  - `memos tag <id> <tag1> [tag2...]`, `memos untag`, `memos list --tag <tag>` CLI commands
  - `POST /api/mem/{id}/tags`, `DELETE /api/mem/{id}/tags/{tag}`, `GET /api/mem/tags/{tag}` REST endpoints

- **Export Command** (STABLE-3)
  - `memos export` CLI command with `--format json|markdown|obsidian`
  - `--output <dir>` and `--tag <tag>` flags
  - JSON: single array file; Markdown: one .md per memory with YAML frontmatter
  - Obsidian format: linked memories become `[[wikilinks]]`
  - `memos.export(options)` SDK method
  - `GET /api/mem/export?format=...` REST endpoint (returns zip for markdown/obsidian)

- **Backup and Restore** (STABLE-4)
  - `memos backup [--output <path>]` copies DB with manifest.json
  - `memos restore <path>` validates manifest, replaces DB
  - Manifest includes: timestamp, version, nodeCount, edgeCount, dbSizeBytes
  - Python `memos-server backup` and `memos-server restore` CLI subcommands
  - Cross-platform path handling via Node `path` module

- **Performance Benchmark** (STABLE-5)
  - `scripts/bench.ts` ESM TypeScript benchmark script
  - Tests insert 1K / 10K / 100K nodes with inline lorem-ipsum content
  - Measures p50/p95/p99 latency for: store, retrieveById, FTS5 search, getNeighbours
  - Outputs table to stdout and writes `scripts/bench-results.json`
  - `tsx` added to devDependencies; `npm run bench` script

- **CHANGELOG** (STABLE-6)
  - This changelog file following Keep a Changelog 1.1.0

- **MCP Adapter** (STABLE-7)
  - `memos mcp` starts a stdio MCP server backed by the configured local SQLite database
  - Exposes `memos_store`, `memos_search`, `memos_retrieve`, `memos_forget`, `memos_graph`, and `memos_context`
  - Exported as `@mem-os/sdk/mcp` for programmatic hosts
  - Designed for direct use from `universal-mcp-toolkit` and other MCP-compatible clients

#### Experimental Features

All experimental features gated behind `experimental` config object:

- **Semantic Search** (EXPERIMENTAL-1)
  - `memos.semanticSearch(query, limit, threshold)` — bag-of-words similarity search
  - Enable with `experimental: { semanticSearch: true }`
  - `RPC: semanticSearch` in bridge

- **Graph Visualization** (EXPERIMENTAL-2)
  - `memos.graphViz()` — returns DOT-format graph string
  - Enable with `experimental: { graphViz: true }`
  - `RPC: graphViz` in bridge

- **Namespaces** (EXPERIMENTAL-3)
  - `namespace` field on MemoryNode for logical grouping
  - `memos.listNamespaces()`, `memos.namespaceCount(ns)` SDK methods
  - Namespace filter on `search()`
  - Enable with `experimental: { namespaces: true }`

- **Context Injection** (EXPERIMENTAL-4)
  - `memos.injectContext(id, depth, maxChars)` — walks graph to gather related context
  - Enable with `experimental: { contextInjection: true }`
  - `RPC: injectContext` in bridge

### Changed

- `MemoryNode` interface extended with `tags`, `expiresAt`, `namespace` fields
- `CreateMemoryInput` extended with `ttl`, `tags`, `namespace` options
- `SearchFilter` extended with `tags` and `namespace` filters
- `StorageAdapter` interface extended with `setTTL`, `clearTTL`, `sweepExpired`, `queryNodesByTag`
- `MemOSConfig` extended with `sweepInterval` and `experimental` options
- `MemOSEvent` union extended with `ttl:expired`
- CLI help text updated with all new commands
- Python server version bumped to 1.5.0-beta.1
- Node.js bridge script extended with all new RPC methods

### Fixed

- SQLite migration now uses `PRAGMA table_info` check instead of `IF NOT EXISTS` on ALTER TABLE (SQLite limitation)
- Directory creation in SQLiteStorage uses `path.dirname` for cross-platform compatibility

## [0.1.1] - 2026-03-23

### Fixed

- Minor bug fixes and documentation updates
- Improved error messages for missing Node.js dependency

## [0.1.0] - 2026-03-22

### Added

- TypeScript SDK with `MemOS` class (store, retrieve, search, forget, summarize, link)
- Graph-based memory model with typed nodes, edges, and metadata
- SQLite storage backend with WAL mode and FTS5 full-text search
- Auto-linking via bag-of-words text similarity
- Extractive summarisation (fully local, no API calls)
- LRU eviction with configurable `maxMemories`
- Event system (node:created, node:updated, node:deleted, edge:created, edge:deleted, link:auto, eviction)
- Custom storage adapter interface (`StorageAdapter`)
- Python HTTP server (FastAPI) on port 7400 with full REST API
- CLI tool (`memos` command): store, retrieve, search, forget, graph, summarize, serve
- Ollama adapter (Python)
- LangChain adapter (Python)
- Docker Compose deployment
- GitHub Actions CI (lint + test + typecheck)
- README, LICENSE, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY docs

[Unreleased]: https://github.com/Markgatcha/memos/compare/v1.6.27...HEAD
[1.6.27]: https://github.com/Markgatcha/memos/compare/v1.6.26...v1.6.27
[1.6.26]: https://github.com/Markgatcha/memos/compare/v1.5.0...v1.6.26
[1.5.0]: https://github.com/Markgatcha/memos/compare/v1.5.0-beta.1...v1.5.0
[1.5.0-beta.1]: https://github.com/Markgatcha/memos/compare/v0.1.1...v1.5.0-beta.1
[0.1.1]: https://github.com/Markgatcha/memos/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Markgatcha/memos/releases/tag/v0.1.0
