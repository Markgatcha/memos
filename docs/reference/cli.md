# CLI reference

Generated from `src/cli-help.ts` by `npm run docs:reference`. Every
command in the dispatch table is listed; if it is not here, it is not a
command.

### `memos init`

```text
memos init [--yes]
```

Interactive setup wizard: picks the database path and embedding provider,
runs a store → search → forget smoke test, and saves ~/.memos/config.json.
--yes accepts all defaults (for scripts; also auto-detected when stdin is
not a TTY). Environment variables (MEMOS_DB_PATH, MEMOS_EMBEDDING_*)
always override the saved config.

### `memos demo`

```text
memos demo [--json]
```

Stores three sample memories in a temporary database, searches for them,
closes the process, reopens the same file, and proves the memories survived.
The temporary database is deleted afterwards. Use it to check the install
without touching your real store.

### `memos store`

```text
memos store "<content>" [--type <type>] [--ttl <seconds>]
```

[--pool <pool>] [--context <ctx>] [--scope user:alice[,agent:coder][,run:r1]]
  [--tags a,b] [--json]

Store a new memory. Example:
  memos store "User prefers dark mode" --type preference

### `memos ingest`

```text
memos ingest <file-or-folder> [--watch] [--namespace documents]
```

[--ext .md,.txt,.pdf] [--chunk-chars 1200]

Ingest documents into memory. Markdown, text, HTML and PDF are supported.
Re-running is incremental: unchanged files are skipped, edited files replace
their old chunks, deleted files remove theirs.

  memos ingest ./notes
  memos ingest ./notes --watch
  memos ingest ./papers --ext .pdf --namespace research

### `memos retrieve`

```text
memos retrieve <id> [--json]
```

Retrieve a single memory by its ID.

### `memos search`

```text
memos search "<query>" [--limit <n>] [--pool event|note|procedure]
  [--scope user:alice[,...]] [--harness <name|all>] [--json]
```

Search memories by text (full-text + semantic when embeddings are on).
Example:
  memos search "dark mode" --limit 5

### `memos recall`

For current fidelity recall, a full query match on an older fact can return
its explicitly recorded live correction. JSON includes `correctedFrom` for
redirected hits. No replacement is inferred from a contradiction, and the
original text is not appended to the prompt. In TypeScript, pass
`{ followCorrections: false }` to `memos.recall` for direct matches only.
History and explicit point-in-time reads do not redirect. These semantics
do not change the SDK's general `search` ranking.

The separate **native** `memos-read` CLI can inspect this path without
loading the SDK. See [Recall Lab checks](../../apps/desktop-gpui/docs/USER-GUIDE.md#check-recall-accuracy).

For long-running SQLite writers, configure `new MemOS({ dbPath,
indexMaintenanceInterval: 300 })` to schedule incremental index work.
The option defaults to 0 (off) and positive values are clamped to at least
60 seconds. Each tick tries a 16-page FTS5 merge and `PRAGMA optimize`,
then skips unchanged ticks when no further merge work is indicated. The
timer is unreferenced and stops on `close()`. This uses the writer's
synchronous SQLite connection, not a separate CPU worker. Monitor
`memos.indexMaintenanceStatus()` for `enabled`, `running`, `runs` and
`errors`. Busy writers take precedence; no full rebuild is scheduled.

```sh
memos recall "postgres pool size" --fidelity adaptive --namespace Atlas --limit 5 --json
```

Use `recall` to inspect the exact evidence the SDK would serve. It scores
local text by weighted query term coverage, without generating embeddings.
The score measures matching words, not the probability that a claim is true.
Use `search` instead for semantic or paraphrase retrieval.

`--fidelity` sets the starting level (`L0` through `L3` or `adaptive`).
The default `L3` serves verbatim text. Adaptive recall can escalate to more
detail when an answer is missing. `--limit` defaults to 10. `--namespace`
is exclusive; `--harness` limits authorship. Current recall skips held,
superseded, expired and not-yet-valid notes.

`--json` returns an array with `id`, `namespace`, `level`, `text`, `score`
and `escalations` for each hit, or `[]` if none match. The command uses
normal SDK initialization. For read-only access without Node, use the
[native portable CLI](../../apps/desktop-gpui/README.md#portable-cli).

### `memos profile`

```text
memos profile [--query <text>] [--max-static <n>] [--max-dynamic <n>]
```

[--recent-days <n>] [--scope user:alice[,...]] [--json]

One-call user profile: STATIC (durable facts — preferences, entities,
facts, best-first by trust) plus DYNAMIC (recent activity inside the
recency window, newest first). This is the block to inject at session
start so the agent knows who it is talking to.
Example:
  memos profile --scope user:alice --recent-days 3

### `memos handoff`

```text
memos handoff "<task>" [--to <harness>] [--from <harness>]
```

[--token-budget <n>] [--lessons <n>] [--namespace <ns>]
  [--scope user:alice[,...]] [--no-reminders] [--json]

Build a compact "continue here" brief for another harness, model, or
session: durable profile, token-budgeted relevant memories with [mem:hex]
citations, procedural lessons, reminders, memory health, and harness
attribution. Read-only. Default output is Markdown.
Example:
  memos handoff "finish the auth refactor" --to codex --token-budget 1200

### `memos forget`

```text
memos forget <id> [--json]
```

Delete a memory by ID. The deletion is recorded in the bitemporal ledger,
so it can be audited (see: memos history <id>).

### `memos summarize`

```text
memos summarize [--json]
```

Print a summary of all stored memories.

### `memos graph`

```text
memos graph [--mermaid] [--json]
```

Print the full memory graph. --mermaid emits a GitHub-renderable
Mermaid diagram (memos graph --mermaid > graph.mmd).

### `memos browse`

```text
memos browse
```

Interactive terminal browser: search, inspect, and forget memories.

### `memos image`

```text
memos image add <path|url> [--caption <text>] [--kind <kind>] [--tags a,b]
```

memos image list [--limit <n>]
memos image search <query> [--limit <n>]
memos image show <ref|id> [--out <path>]
memos image purge

Image memories. Requires --vision (caption track only) or
--vision-clip (also matches image pixels with CLIP). Both can be set
permanently in .memos.json under "vision".

add     Store an image. The caption becomes the memory's text, so
        keyword and semantic search find it like any other memory.
        --kind sets the taxonomy (photo|screenshot|chart|diagram|
        memo|meme|other); --tags adds filter tags.
list    List stored images, newest first.
search  Find images by query — caption leg always, CLIP pixel leg
        when --vision-clip is on.
show    Resolve an [img:...] ref (or a node id) back to its bytes.
        --out writes them to a file.
purge   Delete blobs no live node references any more.

### `memos link`

```text
memos link <src-id> <dst-id> [--json]
```

Create an explicit link between two memories.

### `memos count`

```text
memos count [--json]
```

Show the number of stored memories.

### `memos tag`

```text
memos tag <id> <tag> [tag...] [--json]
```

Add one or more tags to a memory.

### `memos untag`

```text
memos untag <id> <tag> [tag...] [--json]
```

Remove one or more tags from a memory.

### `memos list`

```text
memos list --tag <tag> [--json]
```

List memories carrying a tag.

### `memos export`

```text
memos export [--format json|markdown|obsidian] [--output <path>]
```

[--tag <tag>]

Export memories to a file. Example:
  memos export --format markdown --output ./my-export

### `memos backup`

```text
memos backup [--output <path>]
```

Back up the database file (default: ./memos-backup-<timestamp>.db).

### `memos restore`

```text
memos restore <path>
```

Restore the database from a backup file.

### `memos import-external`

```text
memos import-external <file>
```

[--source auto|chatgpt|claude|generic|mem0|memos]
  [--dry-run] [--no-review] [--max-items <n>] [--namespace <ns>]

Import a memory export file (JSON or JSON Lines, max 256 MiB).
--source auto (default) sniffs the shape:

- chatgpt: conversations.json (user turns)
- claude: conversations.json (human turns; text or content blocks)
- mem0: mem0 / OpenMemory export. text/memory -> content,
  categories -> tags, created_at -> validFrom, metadata ->
  metadata.importMetadata, id -> metadata.importId
- memos: 'memos export --format json' output. Restores ids, createdAt,
  type, tags, and validity window (lossless round-trip; ids that
  already exist are skipped)
- generic: strings or objects with content/text/memory fields

External data is untrusted: every imported memory is stored at the
low-trust 'imported' provenance tier, screened by the write gate, and
held in quarantine until approved ('memos quarantine release <id>').
--no-review admits imports to recall immediately. File tags never
count toward review auto-approval, imports never reschedule or cancel
existing events, and trust signals in the file (provenance,
importance) are never carried over.

### `memos import`

```text
memos import --from chatgpt|claude|slack (--file <path> | --dir <path>)
```

[--synthesize] [--dry-run] [--no-review] [--max-items <n>] [--namespace <ns>]

Import a chat export. --dry-run previews without writing. Imports
(and --synthesize insights) land at the low-trust 'imported' tier and
are held for review; --no-review admits them to recall immediately.

### `memos learn`

```text
memos learn "<lesson>" [--context <ctx>] [--tags a,b] [--json]
```

Capture a procedural lesson — behavioral guidance, not a fact.

### `memos lesson`

```text
memos lesson <id> --outcome success|failure [--json]
```

Record a lesson outcome: reinforces or demotes the lesson's score.

### `memos lessons`

```text
memos lessons [--namespace <ns>] [--limit <n>] [--json]
```

List procedural lessons.

### `memos promote`

```text
memos promote [--apply] [--min-successes <n>] [--max-failure-ratio <r>]
```

[--limit <n>] [--namespace <ns>] [--json]

Review repeated successful recall patterns (from 'memos feedback') as
procedure candidates. Dry-run by default; --apply writes the lessons.
Nothing is promoted from a single success, and high-failure patterns are
excluded.

### `memos cite`

```text
memos cite <id> [--json]
```

Trace a [mem:xxxx] citation token back to its full source memory.

### `memos quarantine`

```text
memos quarantine <list|release> [--limit <n>] [--json]
```

Review the write-gate quarantine queue: list flagged memories, or release
one back into recall.

### `memos harness`

```text
memos harness <list|merge> [--from <db-path>] [--dry-run] [--json]
```

Cross-harness memory: per-harness memory counts (list), or merge another
harness's DB file into this one (merge).

### `memos history`

```text
memos history <id> [--json]
```

Version timeline for one memory: supersedes / superseded-by / derived notes.

### `memos revert`

```text
memos revert (--last | --id <id> | --about <topic> | "<natural language>")
```

[--dry-run] [--reason <r>] [--actor <a>] [--json]

Revert a memory to its previous version. Natural language works too:
  memos revert "forget the last thing I told you"

### `memos reminders`

```text
memos reminders [--due] [--namespace <ns>] [--json]
```

List scheduled event reminders, earliest first. --due shows only reminders
due as of now.

### `memos remind`

```text
memos remind "<text>" at <when> [--json]
```

Store a reminder firing at <when>. Example:
  memos remind "call mom" at tomorrow 9am

### `memos digest`

```text
memos digest [--json]
```

Run consolidation now and print a summary.

### `memos consolidate`

```text
memos consolidate [--dry-run] [--no-merge] [--merge-threshold <cos>]
  [--no-supersede] [--no-summarize] [--no-decay]
  [--decay-half-life <days>] [--min-retention <score>] [--older-than <days>]
  [--namespace <ns>] [--watch] [--interval-min <n>] [--json]
memos consolidate --undo <action-id> [--dry-run]
```

Offline maintenance pass. It merges duplicates reversibly: identical
normalized content, or cosine similarity of at least 0.95 with matching
negation and numbers. Folded memories are kept as history. It confirms only
clear same-fact replacements among unresolved contradictions, archives stale
memories, supersedes decayed ones, and distills cluster summary notes.
Quarantined memories are never touched. Memories released from quarantine are
held for review. `--dry-run` prints the full plan and writes nothing. Each
merge and supersession prints an action id, and `--undo <id>` reverses it. See
[Operations: merge and supersede-confirm](../operations.md#merge-and-supersede-confirm).

### `memos dream`

```text
memos dream [--dry-run] [--namespace <ns>] [--json]
```

[--schedule hourly|daily|weekly]

Consolidation with a report: merged duplicates, superseded memories,
archived rows, cluster notes, and contradiction findings. --schedule keeps
the process running and repeats the pass on that cadence (ctrl+c to stop);
use cron or Task Scheduler for a background run.

### `memos encrypt`

```text
memos encrypt --db <path> --key <key>
```

Encrypt the database in place (requires better-sqlite3-multiple-ciphers).
The key can also come from the MEMOS_KEY environment variable. The
previous plaintext file is kept as a backup.

### `memos decrypt`

```text
memos decrypt --db <path> --key <key>
```

Remove encryption in place. The previous encrypted file is kept as a backup.

### `memos stats`

```text
memos stats [--json]
```

Token-savings telemetry for this process (packs built, tokens injected
vs naive baseline).

### `memos health`

```text
memos health [--json]
```

Hygiene and usefulness report: contradiction pressure, expired rows,
low-confidence share, quarantine count, and outcome-conditioned recall
rate, with actionable findings and a heuristic grade.

### `memos audit`

```text
memos audit [--expect-tip <hash>] [--limit <n>] [--json]
```

Assemble the full audit artifact: hash-chain verification, provenance/source
inventory, quarantine register, deletion certificates, semantic-search
health, and recommendations. --expect-tip checks an externally recorded tip
so truncation is detectable. Exits 1 when the chain fails.

### `memos eval`

```text
memos eval [--limit <n>] [--k <n>] [--from-sessions]
```

[--corpus <path>] [--namespace <ns>] [--json]

Evaluate retrieval on YOUR store. Default self mode samples recent memories,
uses a fragment of each as the query, and reports Hit@K, MRR, latency, and
token cost. --corpus runs a JSON array (or {cases:[...]}) of
{query, relevantIds}. This is an index-health check, not a public benchmark.

### `memos explain`

```text
memos explain "<query>" [--id <memoryId>] [--limit <n>]
```

[--namespace <ns>] [--pool <event|note|procedure|visual>] [--json]

Explain a ranking: per-leg score signals, lifecycle status, supersede
chain, outcome utility, and the relevance-gate verdict. Pass --id to
diagnose one memory that should have matched but did not.

### `memos explain-error`

```text
memos explain-error <code> [--json]
```

Explain a MemOS error code: what probably went wrong, the likely causes
(most probable first), and how to fix it. Accepts the full code or a short
spelling (db_locked, memos-db-locked). With no code, lists every error code.
  memos explain-error MEMOS_DB_LOCKED
  memos explain-error db-locked
  memos explain-error            # list all codes

### `memos feedback`

```text
memos feedback --query "<query>" --used <id[,id]> --outcome success|partial|failure
```

[--weight <n>] [--note <text>] [--json]

Record which recalled memories the agent actually used and whether the
task succeeded. Future ranking is promoted/demoted from this evidence.

### `memos compact`

```text
memos compact [--stats] [--namespace <ns>] [--limit <n>] [--dry-run]
```

Fidelity backfill: generate missing L1/L2 levels for stored memories.
--stats shows average tokens per level.

### `memos doctor`

```text
memos doctor [--json]
```

Health-check the store, embedding config, and endpoints. Prints findings
with pointers to the Troubleshooting Playbook.

### `memos connect`

```text
memos connect <target> [--write] [--json]
```

Register the MemOS MCP server with a coding harness: claude-code, cursor,
windsurf, cline, opencode, codex, gemini, hermes, kilo, pi, openclaw, zed,
goose, or generic. --write saves the config where the harness uses a
dedicated file; YAML/merged configs are printed for you to paste.

### `memos reindex-embeddings`

```text
memos reindex-embeddings [--purge-stale]
```

Re-embed all memories with the configured provider. --purge-stale deletes
vectors produced by other models first.

### `memos extract-facts`

```text
memos extract-facts --transcript <path> [--namespace <ns>]
```

[--min-confidence <n>] [--dry-run] [--json]

Extract durable facts from a session transcript (Claude Code JSONL or
plain text) and store them. Uses the same extractFacts() path as the
session hook. --dry-run shows what would be stored without writing.

### `memos session-hook`

```text
memos session-hook [--transcript <path>] [--opencode-session <id>] [--namespace <ns>] [--json]
```

Session-end hook entrypoint for Claude Code / OpenCode. Claude Code
passes hook JSON (with transcript_path) on stdin; the OpenCode plugin
passes --opencode-session <id> and memos loads the session from
OpenCode's data dir. Extracts durable facts from the transcript and
stores them. Fail-open: never breaks session teardown. Set
MEMOS_SKIP_SESSION_HOOK=1 to opt out.

### `memos dashboard`

```text
memos dashboard [--port <n>] [--no-open]
```

Start a local web dashboard for browsing, searching, and visualizing
the memory graph. Opens the browser automatically unless --no-open.
The server binds to 127.0.0.1 only.

### `memos sync`

```text
memos sync <export|import|status> [options]
```

Encrypted cross-machine sync. Export memories to an encrypted bundle,
move it to another machine yourself (cloud drive, USB, scp), and import
it there.

  memos sync export --output <file> [--passphrase <passphrase> | --passphrase-file <path>]
  memos sync import --input <file> [--strategy skip-existing|last-write-wins]
  memos sync status --input <file>

AES-256-GCM: every record field (id, content, type, tags, timestamps…)
is encrypted; bundle metadata is authenticated. The key can be a
passphrase (PBKDF2-derived, prompted interactively on a TTY when not
given), a 32-byte key file, or MEMOS_SYNC_KEY. Import preserves
original IDs and timestamps; content-identical records are never
duplicated. Local-first: import only adds, or replaces the conflicting
record under last-write-wins.

### `memos log`

```text
memos log <verify|show|checkpoint> [options]
```

Tamper-evident mutation log. Every memory mutation (store, import,
update, forget) appends a hash-chained entry; verify recomputes the
chain and cross-checks each node's current content against its latest
log entry.

  memos log verify [--expect <hash>]   Verify the chain; exit 1 on tampering.
  memos log show [--limit N]           Print the N most recent entries.
  memos log checkpoint                 Print the tip hash to anchor externally.

The log detects edited/deleted/reordered rows and nodes changed
directly in the DB — but a full-chain rewrite by someone with raw DB
write access is only provable against an external checkpoint: write
the checkpoint hash down somewhere the DB writer can't reach (paper,
another machine, a signed commit), then verify with --expect later.

### `memos beta`

```text
memos beta [enable|disable|status]
```

Opt in or out of the beta channel. With beta enabled, memos checks (at most
every 6 hours, cached) whether a newer fully-successful main commit exists —
CI, Prebuilds, and CodeQL all green — and prompts you to update. Default: off.

### `memos update`

```text
memos update [--check] [--yes]
```

Check for the newest fully-successful main commit (CI, Prebuilds, and CodeQL
all green) and install it from source. Beta users are prompted automatically;
this command works for anyone.

  memos update --check   just report what's available, don't install
  memos update --yes     install without asking (for scripts)

Installing builds from source with pnpm (PATH or corepack) into
$MEMOS_HOME/beta/<sha> and repoints $MEMOS_HOME/bin/memos at it.

### `memos mcp`

```text
memos mcp [--db <path>]
```

Start the MemOS MCP stdio server (for MCP clients to connect to).

### `memos trio`

```text
memos trio [--up]
```

Show (or with --up, launch) the full AI Trio: MemOS + LLM-Guardian +
Universal-MCP-Toolkit.

### `memos completion`

```text
memos completion <bash|zsh|fish>
```

Print a shell completion script to stdout. Install it, e.g.:
  memos completion bash >> ~/.bashrc
  memos completion zsh > ~/.zfunc/_memos      # with ~/.zfunc on $fpath
  memos completion fish > ~/.config/fish/completions/memos.fish

### `memos help`

```text
memos help
```

Show the full command list. For one command: memos <command> --help
