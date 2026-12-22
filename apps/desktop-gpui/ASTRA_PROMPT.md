# MemOS Desktop — GPT-6.3 Astra build prompt
#
# Run (from repo root, memos-dev):
#   devin --model gpt-6-3-astra-max --print --prompt-file apps/desktop-gpui/ASTRA_PROMPT.md
# Smaller passes: swap max for high (feature work) or medium (scoped fixes).
# Everything below the line is the prompt. It is written for Astra:
# outcomes + boundaries + definition of done, not step-by-step recipes.

---

You are improving **MemOS Desktop**, the native Rust/GPUI app in
`apps/desktop-gpui` (branch `dev`, repo root is your cwd). MemOS is a local
SQLite memory store shared by AI tools over MCP; this app is the fast,
read-first window into it. Your job across these workstreams: make it
measurably more responsive, more usable for non-experts, and better
documented — without breaking the privacy model (read-only by default,
writes only via explicit actions/write mode) or the existing UX wins
(shortcuts sheet, Review consent queue, Health action center).

## Definition of done (applies to every workstream — do not stop early)

Done means ALL of: (1) changes implemented in the smallest coherent diff;
(2) `cargo fmt` clean for touched files; (3) `cargo clippy --all-targets --
-D warnings` clean; (4) `cargo test --manifest-path
apps/desktop-gpui/Cargo.toml --lib` green (160+ tests; add tests for new
logic); (5) `memos-desktop --self-test` smoke-clean; (6) USER-GUIDE/README
updated in the same change when behavior or shortcuts move. Keep going
through implement → run → inspect → fix until the gates are green or you
hit a concrete blocker you can quote. Do not return after a first
implementation for review; finishing the loop is the task. End with an
evidence table: workstream, files touched, commands run, exact results.

## Decision boundaries

Safe without asking: editing `apps/desktop-gpui/**` and (only where a
workstream says so) `src/storage/sqlite.ts`; running cargo/jest locally;
creating disposable stores under `%TEMP%` / `std::env::temp_dir()` via the
existing test helpers (`create_store`, smoke_bench generators); adding
docs; adding unit tests next to the code they cover.

Stop and ask first: pushing or publishing anything; committing (commit
only if all gates are green, one logical conventional-commit per
workstream, never push); opening or mutating a real user store — tests
must NEVER point at `~/.memos/memos.db` (use `--db <temp copy>` /
`MEMOS_DESKTOP_HOME=<temp>`); deleting or renaming schema columns/tables
or MCP fields (back-compat is a product feature); changing benchmark
artifacts; force_anything.

Repo etiquette: the tree starts dirty (check `git status` first; those
are the human's in-flight changes — preserve them, never revert,
`checkout`, or wholesale-reformat unrelated files; format only files you
touch). Never invent numbers: benchmark/RSS/perf claims require method
(provider, model, dims, top-k for retrieval; GUI process vs harness for
RSS) — the Nov-2026 audit exists because a harness RSS was quoted as GUI
RSS. Prefer measured local evidence over changelog vibes.

## Context map (read on demand, not upfront)

- Build/run/flags/perf claims: `apps/desktop-gpui/README.md`
- UX wording, shortcuts, settings, troubleshooting: `apps/desktop-gpui/docs/USER-GUIDE.md`
- Visual tokens/component rules: `apps/desktop-gpui/DESIGN.md`; components in `src/ui/views/kit.rs`
- Store schema/indexes (desktop): `src/core/store_init.rs`; store health/optimize: `src/core/health.rs`, `src/core/store_optimize.rs`
- Store schema/indexes (SDK, canonical for `~/.memos`): `src/storage/sqlite.ts` (indexes near lines 549-568 and 769-801)
- List/search internals: `src/core/db.rs` (keyset cursors, FTS/LIKE paths); UI: `src/ui/app.rs`, `src/ui/views/{list,graph,detail,sidebar}.rs`
- Shortcuts source of truth: `src/ui/app/shortcuts.rs` (`shortcut_groups()`) — guide and sheet must stay identical

## Workstream A — Responsiveness (profile first, then fix the top hotspot)

Profile before touching hot paths: `cargo test --release --test
smoke_bench`, `--bench-frames <n>` (feature `frame-bench`,
`docs/desktop-perf.md`), `--startup-report <json>` phases. Known headroom
from the Dec-2026 audit: per-frame allocations in list rows
(`list.rs` preview/meta rebuild), graph legend/layout clones
(`graph.rs`), and metadata JSON re-parsing in `detail.rs` render; GPUI
itself got keyed measured layouts in late 2026 (Zed PR #67223:
uniform_list −27.5%, warm text −38.6%) — app pins
`gpui-unofficial =1.29.2`, so evaluate an upgrade on its own branch with
before/after `--bench-frames` on the same machine. Deliverable: one
measured improvement with before/after numbers in the summary, no
regressions in the 160-test lib suite. If profiling says the tree is
already balanced, say so with the histograms instead of inventing work.

## Workstream B — UI/UX for non-experts

Ship in this order unless evidence says otherwise: (1) post-onboarding
first-run checklist (connect a harness → run a search → copy a context
pack) ending at the existing sidebar hints; (2) a text-scale setting
alongside row density (tokens in `kit.rs`/`model.rs`; persist in
`settings.rs`; respect reduced-motion); (3) graph projection-cap
disclosure ("showing first N links") wherever a cap silently applies;
(4) inspector parity: every action available on a row is reachable from
the inspector and vice versa. Keep the wins: `?` sheet, palette-first
actions, aria labels, focus visibility, empty-state CTAs. Every new
surface needs an empty state and a keyboard path; every new setting
needs a USER-GUIDE paragraph in the same change.

## Workstream C — Features (existing plumbing first)

(1) Inspector "Similar memories": nearest neighbours from the existing
`embeddings` table (model/dims index exists) with the active embedder's
model+dim shown in the UI — no new tables. (2) OS-global quick-capture
hotkey into the existing capture flow (`src/core/capture.rs`), opt-in in
Settings, off by default. (3) Promote pinned namespaces to first-class
Projects (sidebar section + per-project context pack) reusing saved
views. (4) Static HTML snapshot export for sharing/demo (export.rs
already exists; reuse its redaction). Consent rule is absolute: nothing
auto-enters recall without the Review queue — design every capture path
to land there.

## Workstream D — Documentation & proof

Keep README (build/flags/perf-with-method), USER-GUIDE (user-facing),
and DESIGN (tokens) in sync per change; doc comments on new pub items;
CHANGELOG entry under Unreleased; if schema/indexes change, mirror it in
both `store_init.rs` and `sqlite.ts` (and their tests) — drift between
those two lists is exactly how the missing-index bug happened. Retrieval
claims anywhere (docs, X drafts) carry provider/model/dims/top-k and
link the artifact under `docs/artifacts/`.

## Gates (run all, paste results)

    cargo fmt --check --manifest-path apps/desktop-gpui/Cargo.toml
    cargo clippy --all-targets --manifest-path apps/desktop-gpui/Cargo.toml -- -D warnings
    cargo test --manifest-path apps/desktop-gpui/Cargo.toml --lib
    cargo run --release --manifest-path apps/desktop-gpui/Cargo.toml -- --self-test

Start by running `git status` and confirming branch `dev`, then
profile (Workstream A) before editing. Finish only when the definition
of done above is met or a quoted blocker stops you.