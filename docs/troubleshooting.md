# Troubleshooting Playbook

Symptom → diagnose → fix for the failure modes MemOS users actually hit.
Run **`memos doctor`** first — it's the one-command health check for the
store, schema, integrity, config, and embeddings. It runs locally with no
network calls (add `--network` to probe configured endpoints), tags findings
with [`MEMOS-E1xx` codes](#doctor-codes-memos-e1xx), and exits 1 on any
failure. Every entry below tells you which doctor output to paste into a
GitHub issue if you're still stuck, or attach a
[`memos support-bundle`](#sharing-diagnostics-safely) instead.

---

## Structured errors and crash reports

Every CLI failure prints a code, what probably went wrong, what to do, the
context that caused it, and the path to a redacted crash report:

```
MemOS error [MEMOS_DB_LOCKED]
  database is locked
  what probably went wrong: Another process holds a write lock (or a long
  write is in progress) and MemOS's busy timeout expired first. SQLite allows
  many concurrent readers but exactly one writer.
  what to do: Another MemOS process is writing. Wait a moment, then retry...
  context:
    dbPath: C:\Users\you\.memos\memos.db
  docs: https://github.com/Markgatcha/memos/blob/main/docs/troubleshooting.md
  crash report: C:\Users\you\.memos\crash-reports\crash-...json
  set MEMOS_DEBUG=1 for the stack trace
```

### Explaining an error code

`memos explain-error <code>` prints what probably went wrong, the likely
causes (most probable first), and how to fix it:

```bash
memos explain-error                # list every code
memos explain-error MEMOS_DB_LOCKED
memos explain-error db-locked      # short spellings work too
memos explain-error --json         # machine-readable explainer
```

`memos doctor` also prints the explainer for the latest crash report, and its
`--json` output includes a `lastCrashExplainer` object.

### Error codes

| Code | What probably went wrong |
| --- | --- |
| `MEMOS_DB_OPEN` | The SQLite store could not be opened: missing/unwritable path or a native binding that failed to load |
| `MEMOS_DB_LOCKED` | Another process holds the write lock and the busy timeout expired first |
| `MEMOS_DB_CORRUPT` | The file's pages no longer parse as SQLite — copies/syncs mid-write, interrupted writes, failing disks |
| `MEMOS_DB_ENCRYPTED` | The store is encrypted (or not a database) and the key is missing or wrong |
| `MEMOS_MIGRATION_FAILED` | A schema upgrade step failed; the store was left at the previous schema |
| `MEMOS_EMBEDDING_UNAVAILABLE` | No embedder is reachable: Model2Vec not installed, Ollama/endpoint down, offline cache |
| `MEMOS_EMBEDDING_FAILED` | An embedder was reachable but errored during inference (input, OOM, corrupt model cache) |
| `MEMOS_PROVIDER_AUTH` | The provider rejected credentials with 401/403 — missing, revoked, or under-permissioned key |
| `MEMOS_PROVIDER_RATE_LIMIT` | The provider throttled the request (429) — quota, shared key, retry storm |
| `MEMOS_PROVIDER_TIMEOUT` | No response within the timeout — proxy/VPN, wrong base URL, cold provider, oversized batch |
| `MEMOS_CONFIG_INVALID` | `~/.memos/config.json` or `.memos.json` is unparseable or fails validation |
| `MEMOS_INVALID_INPUT` | Input failed validation before the store was touched (flags, JSON-RPC, tool args) |
| `MEMOS_NOT_FOUND` | No row matches the id — forgotten, archived, mistyped, or a different `--db` |
| `MEMOS_IO` | An OS-level file operation failed — full disk, permissions, Windows file locks |
| `MEMOS_MCP_TOOL_FAILED` | A tool raised inside the MCP server; the payload carries the underlying code when known |
| `MEMOS_BRIDGE_UNAVAILABLE` | The HTTP server's Node bridge is not running — bad first-run install or Node not on PATH |
| `MEMOS_BRIDGE_CRASHED` | The bridge died or went silent mid-request — OOM, native-module fault, killed child |
| `MEMOS_SERVER_ERROR` | An unexpected exception escaped the server's request handling (a bug or environment fault) |
| `MEMOS_UNKNOWN` | An unexpected error MemOS could not classify — see the crash report |

### HTTP error shape

Bridge-sourced failures from the Python server return a structured `detail`
object, not a plain string:

```json
{
  "detail": {
    "code": "MEMOS_BRIDGE_CRASHED",
    "message": "No response from MemOS bridge.",
    "hint": "Check the server stderr ...",
    "explanation": "The bridge produced no usable answer ..."
  }
}
```

Failures raised by the Node bridge forward the SDK's own explainer
(`MEMOS_*` code, hint, explanation). Unhandled 500s use `MEMOS_SERVER_ERROR`
with the same shape. 4xx responses for client errors keep their plain-string
`detail` as before.

`memos doctor` prints the latest crash report reduced to its code, catalogue
summary, timestamp, and command name (raw arguments can quote memory text, so
they are never printed) and includes it in `--json` output. Crash reports never
include raw key material: secret-looking context keys are replaced with
`[redacted]`, and messages pass through the same secret scrubber as logs. To
inspect a report:

```bash
memos doctor --json | jq '.lastCrash'
```

Set `MEMOS_CRASH_DIR` to change the report directory.

## "Database not found" at a path you expected to work

**Symptom**

A command that touches the database exits with something like:

```
Error: Database not found at /home/you/.memos/memos.db
```

**Diagnose**

The database path resolves in this order: `--db` wins, then
`~/.memos/config.json` (written by `memos init`), then the SDK default
`~/.memos/memos.db`. The error means no file exists at the resolved path —
either MemOS was never initialized here, or the DB lives somewhere else
(`MEMOS_DB_PATH` / `~/.memos/config.json` not in effect for this shell).

**Fix**

- If you never ran setup on this machine: `memos init` — it creates the
  store and saves your path choice.
- If your DB lives elsewhere: pass `--db <path>` (or set `MEMOS_DB_PATH`)
  to every CLI command, including `mcp`.
- If the file was deleted: MemOS can't resurrect it. `memos backup` only
  works while a DB exists — make one _before_ you need it.

**Escalate:** paste the exact error line plus the `Store:` line from
`memos doctor --db <path>`, so the issue shows which path was resolved.

---

## Embeddings silently fell back to local-hash

**Symptom**

Semantic search works but feels no better than keyword search. `memos doctor`
prints something like:

```
Embedding provider: fastembed (fallback — @huggingface/transformers not installed, using deterministic local-hash vectors).
```

**Diagnose**

A bare `new MemOS()` (and the MCP server) enables embeddings by default —
but real local vectors need the optional peer dependency
`@huggingface/transformers`. Without it, MemOS degrades to a deterministic
local-hash embedder with a one-time install warning instead of failing, so
everything _runs_ while the semantic leg is much weaker. Run
`memos doctor` and look at the `Embedding provider:` line — it reports
whether the fallback is active and why.

**Fix**

1. `pnpm add @huggingface/transformers`
2. Re-embed the store so hash vectors are replaced with real ones:
   `memos reindex-embeddings`
3. Re-run `memos doctor` — the provider line should show no fallback.

**Escalate:** paste the full `Embedding provider:` line from `memos doctor`
and the output of `npm ls @huggingface/transformers` in your project.

---

## Search returns nothing (or weak results)

**Symptom**

`memos search` / `memos_search` misses memories you know exist, or results
got noticeably worse after you switched embedding providers/models.

**Diagnose**

Run `memos doctor` and read the two embedding lines:

- `Only X/Y memories have embeddings.` — partial coverage silently weakens
  the semantic leg (new writes embed; old ones never backfilled).
- `Embeddings from N different models: ...` — vectors from different
  models are never compared against each other, so after a model switch
  the semantic leg only sees the subset embedded with the _current_ model.
- `Embedding endpoint <url> unreachable` — when `MEMOS_EMBEDDING_*` points
  at an OpenAI-compatible server (e.g. `scripts/embed-server.py` or
  `llama-server --embedding`), `memos doctor --network` probes `<baseUrl>/models`; a failure
  means the server isn't up or the URL is wrong, and search falls back to
  keyword-only scoring.
- `Embeddings disabled — semantic search falls back to keyword scoring.` —
  you opted out (`embeddings: { enabled: false }` or the `off` choice in
  `memos init`); this is expected, not a bug.
- `Rerank endpoint <url> unreachable` — rerank is optional; when
  `MEMOS_RERANK_URL` fails, results just use the base ranking. Fix the URL
  or unset it; nothing else is needed.

**Fix**

- Partial coverage: `memos reindex-embeddings`
- After a model switch: `memos reindex-embeddings --purge-stale` (deletes
  the other models' vectors first, then re-embeds everything with the
  current provider)
- Unreachable endpoint: start the embedding server and confirm
  `MEMOS_EMBEDDING_BASE_URL` — or unset the `MEMOS_EMBEDDING_*` vars to fall
  back to local fastembed/hash
- Then re-run `memos doctor` until the model list shows exactly one model
  and coverage is complete.

**Escalate:** paste the `Store:` and `Embedding models:` lines from
`memos doctor`, plus the model/provider you switched from and to.

---

## MCP server runs but the harness doesn't see it

**Symptom**

The server starts (it waits on stdin — that's normal for stdio), but the
harness shows no `memos__*` tools, or it sees an empty/different database
than the CLI does.

**Diagnose**

1. Smoke-test the server itself, bypassing the harness:
   ```bash
   memos mcp --db /tmp/probe.db < /dev/null; echo "exit=$?"
   ```
   Exit `0` with **zero bytes on stdout** means the server starts fine —
   anything printed to stdout would corrupt the MCP stdio protocol, so
   this failing points at a startup problem (native binding, DB path),
   not a harness-config problem.
2. `memos connect <target>` prints the exact JSON config for your harness
   (claude-code, cursor, windsurf, cline, opencode, codex, gemini, generic).
   Check that the `env` block carries `MEMOS_DB_PATH` (if you use `--db`)
   and your `MEMOS_EMBEDDING_*` vars — the server inherits its config from
   those, not from your shell.
3. If tools still don't appear, the harness usually needs a restart
   (e.g. Cursor: "restart Cursor, then enable the memos server in MCP
   settings").

**Fix**

- Use the printed config verbatim, or `memos connect <target> --write` to
  write the file directly (`--force` to overwrite).
- If you use a custom `--db`, re-run `memos connect` so `MEMOS_DB_PATH` is
  baked into the entry — otherwise the harness opens the default
  `~/.memos/memos.db` and sees nothing.
- Restart the harness after changing its MCP config.

**Escalate:** paste the smoke-test result, the harness name/version, the
config entry from `memos connect <target>` (redact nothing — it contains
no secrets), and the `Semantic search probe:` line from `memos doctor`.

---

## "harness merge" results look wrong

**Symptom**

`memos harness merge --from other.db` imports fewer nodes than expected,
reports `remapped` IDs, or errors out.

**Diagnose**

Always start with a dry run — it reports exactly what _would_ happen
without writing anything:

```bash
memos harness merge --from other.db --dry-run --json
```

- Missing `--from` is a usage error, not a bug: the source DB path is
  required.
- `remapped <sourceId> → <targetId>` is normal: the target already had a
  node with that ID, so the import got a fresh one instead of colliding.
- Remember the merge is **point-in-time, not live sync** — memories written
  to the source DB after the merge won't follow.

**Fix**

- Verify the `--from` path is the DB you think it is
  (`memos doctor --db <path>` on it first).
- Run without `--dry-run` once the dry run looks right.
- Re-run the merge later if the source keeps changing (it's a one-shot).

**Escalate:** paste the full `--dry-run --json` output and what you
expected instead.

---

## A memory is stuck in quarantine (false positive)

**Symptom**

A legitimate memory never shows up in recall. Nothing errored — it was
stored, just flagged.

**Diagnose**

The write-gate classifier quarantines prompt-injection-shaped writes; they
stay stored but are excluded from recall until reviewed:

```bash
memos quarantine list          # review queue, most recently flagged first
```

Each row shows the reason. Note that the meta-discussion exemption
(discussing attacks, quoting clichés) only _halves_ signals — one more
signal still quarantines.

**Fix**

```bash
memos quarantine release <id>  # make it recallable again
```

Release preserves the audit trail (`quarantinedAt` / `quarantineReason` stay
on the node, `metadata.releasedFromQuarantine: true` is added). It restores
recall — it does **not** launder trust: the memory still reports
`untrusted_source: true` to agents until a human promotes its provenance
tier. Full policy: [Provenance & Trust](provenance-trust.md).

**Escalate:** paste the quarantine-list row (id + reason) and why you
believe the memory is benign. If the same phrasing keeps getting flagged,
say so — that's classifier feedback.

---

## "memos init" hangs in CI or a non-TTY shell

**Symptom**

`memos init` hangs forever in CI, Docker builds, or piped stdin.

**Diagnose**

The wizard builds an interactive readline prompt for the database path and
provider unless you pass `--yes` — there is no TTY check, so with piped or
closed stdin it waits on the first prompt indefinitely.

**Fix**

- In CI/scripts: `memos init --yes` — accepts all defaults (or keeps the
  existing `~/.memos/config.json`) without prompting.
- Alternatively seed `~/.memos/config.json` directly, or set
  `MEMOS_DB_PATH` / `MEMOS_EMBEDDING_*` — environment variables always
  override the saved config.

**Escalate:** paste the exact command, the CI runner OS, and
`node --version`.

---

## better-sqlite3 native binding errors

**Symptom**

Any command fails immediately on startup with an error like:

```
Could not locate the bindings file ... better-sqlite3
```

or `... was compiled against a different Node.js version`.

**Diagnose**

MemOS stores everything in SQLite via `better-sqlite3` (v13), which ships
N-API prebuilds at `prebuilds/<platform>-<arch>.node` — no compiler needed,
but the prebuild must match your Node version and CPU architecture, and
the package requires **Node ≥ 22**.

**Fix**

1. Use Node 22 or newer (`node --version`).
2. Clean reinstall: delete `node_modules` and run `npm ci` again (this
   resolves most arch/version mismatches).
3. If it persists on an unusual platform, `npm rebuild better-sqlite3`.

**Escalate:** paste `node --version`, `npm --version`, your OS/arch, and the
exact binding error.

---

## An encrypted database won't open

**Symptom**

`memos encrypt` fails with:

```
Error: Encryption requires the optional driver better-sqlite3-multiple-ciphers.
Install it with: npm i better-sqlite3-multiple-ciphers
```

or commands against an encrypted DB fail to open it.

**Diagnose**

Encryption is opt-in: `memos encrypt` / `memos decrypt` need the optional
cipher driver (the default driver can't read encrypted files), and every
other command opens the store with `--key <key>` or the `MEMOS_KEY`
environment variable. `memos encrypt` keeps the original as
`<path>.plaintext.bak`.

**Fix**

- Install the driver: `npm i better-sqlite3-multiple-ciphers`
- Pass the key explicitly: `--key <key>` or set `MEMOS_KEY`.

**Escalate:** paste the exact error and whether the DB was encrypted with
`memos encrypt` — never paste the key itself.

---

## Doctor codes (MEMOS-E1xx)

`memos doctor` prints one `PASS`, `WARN`, or `FAIL` line per check. Any
`FAIL` exits with status 1. Each line that does not pass carries one of the
codes below. When the store is missing, unreadable, or corrupt, the doctor
stops before the store is opened, so it never creates or writes to a store.

| Code | Level | Meaning |
| --- | --- | --- |
| MEMOS-E101 | fail | Memory store not found |
| MEMOS-E102 | fail | Memory store cannot be opened |
| MEMOS-E103 | fail | Encrypted store: key missing or rejected |
| MEMOS-E104 | fail | SQLite integrity check failed |
| MEMOS-E105 | warn | Store schema is behind this version |
| MEMOS-E106 | warn | Write-ahead log is unusually large |
| MEMOS-E107 | warn | Low free disk space |
| MEMOS-E108 | warn | Unknown `MEMOS_*` environment variable |
| MEMOS-E109 | fail / warn | Invalid MemOS config file |
| MEMOS-E110 | fail | MCP handshake failed |
| MEMOS-E111 | warn | Memories missing embeddings |
| MEMOS-E112 | warn | Embeddings from mixed or stale models |

### MEMOS-E101

**Memory store not found.**

- **Causes:** a typo in `--db`. A `dbPath` in `~/.memos/config.json` or
  `.memos.json` that points somewhere else. Running as a different user, which
  means a different home directory. The store was moved or deleted.
- **Fix:** point `--db` at the right file, or run `memos init` to create a
  store. The doctor never creates one, so this check fails until a store
  exists.

### MEMOS-E102

**Memory store cannot be opened.**

- **Causes:** file permissions. The path is a directory or a file that is not
  a database. Another program holds an exclusive lock. The doctor line shows
  the SQLite error code, for example `SQLITE_CANTOPEN` or `SQLITE_BUSY`.
- **Fix:** check the file's owner and permissions, and close other tools that
  have the file open. Keep the store out of cloud-synced folders.

### MEMOS-E103

**Encrypted store: key missing or rejected.**

- **Causes:** the store was encrypted with `memos encrypt` but this shell has
  no key. The key is wrong. `.memos.json` `privacy.cipherKeyEnv` names a
  different variable. The file is not a SQLite database at all.
- **Fix:** provide the key with `--key`, `MEMOS_KEY`, or the variable named by
  `privacy.cipherKeyEnv`. If the store is not encrypted, unset the key. See
  [An encrypted database won't open](#an-encrypted-database-wont-open).

### MEMOS-E104

**SQLite integrity check failed.**

- **Causes:** power loss or a crash during a write. Copying the `.db` file
  without its `-wal` file. A sync tool such as Dropbox or OneDrive rewriting
  the file while SQLite has it open. Disk errors.
- **Fix:** stop every MemOS process. Copy the `.db`, `-wal`, and `-shm` files
  aside, then run `memos restore <backup>`. Do not keep writing to the corrupt
  file.

### MEMOS-E105

**Store schema is behind this version.**

- **Causes:** an older MemOS last opened the store, or another tool created it,
  or the file is empty. The doctor line lists the pending columns.
- **Fix:** back up the store, then run any `memos` command once, for example
  `memos stats`. Migrations are additive and run when the store opens. The
  doctor opens the store read-only, so it never migrates it.

### MEMOS-E106

**Write-ahead log is unusually large (over 64 MiB).**

- **Causes:** a long-lived reader stops SQLite from checkpointing, such as an
  MCP server, a dashboard, or an open `sqlite3` shell. Heavy write bursts.
- **Fix:** restart long-running MCP servers and dashboards. SQLite checkpoints
  the WAL when the last connection closes.

### MEMOS-E107

**Low free disk space (under 256 MiB on the store's volume).**

- **Fix:** free some space. Writes, backups, and migrations all need room for
  the WAL and temporary files.

### MEMOS-E108

**Unknown `MEMOS_*` environment variable.**

- **Causes:** a typo such as `MEMOS_EMBEDING_MODEL`. A variable from a
  different MemOS version. A variable that belongs to another tool.
- **Fix:** rename or unset it. MemOS ignores variables it does not recognise.
  The doctor prints the names but never the values.

### MEMOS-E109

**Invalid MemOS config file.**

- **Causes:** `.memos.json` is not valid JSON, which fails the check, and
  every other command refuses to start. Unknown top-level keys only warn,
  because MemOS ignores them.
- **Fix:** `.memos.json` accepts `scope`, `consolidation`, `embeddings`,
  `vision`, and `privacy`. `~/.memos/config.json` accepts `version`, `dbPath`,
  and `embeddings`.

### MEMOS-E110

**MCP handshake failed.** The doctor starts a throwaway MCP server inside its
own process on an empty in-memory store, then sends `tools/list`. It opens no
sockets and never touches your store.

- **Causes:** a broken or partial install, for example missing
  `@modelcontextprotocol/*` packages. A native binding mismatch after a
  Node.js upgrade.
- **Fix:** reinstall with `npm i -g @mem-os/sdk`. See
  [better-sqlite3 native binding errors](#better-sqlite3-native-binding-errors).

### MEMOS-E111

**Memories missing embeddings.**

- **Fix:** run `memos reindex-embeddings`. See
  [Search returns nothing or weak results](#search-returns-nothing-or-weak-results).

### MEMOS-E112

**Embeddings from mixed or stale models.**

- **Fix:** run `memos reindex-embeddings --purge-stale` after you change the
  embedding model.

---

## Sharing diagnostics safely

Instead of pasting doctor output, which can include your store path, attach
a support bundle:

```bash
memos support-bundle --output memos-bundle.md
```

The command prints the exact list of fields before it writes the file. The
bundle holds versions, schema version, row counts, config key names, doctor
statuses, and recent error codes. It never holds memory content, titles,
tags, paths, or environment variable values, and nothing is sent anywhere.
See [privacy.md](privacy.md) for the full field inventory.
