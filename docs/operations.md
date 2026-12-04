# Operations

How to run a MemOS store over months rather than a demo.

## Backup and restore

```bash
memos backup --out ./backups/memos-$(date +%F).db
memos restore ./backups/memos-2026-11-01.db
```

`backup` uses SQLite's online backup API, so it is safe while the process is
running. If you copy the file manually, stop writes first and include `-wal`
and `-shm`. Test a restore into a scratch `MEMOS_DB_PATH` before you need it.

## Health

```bash
memos doctor
memos health --json
memos diagnostics
```

- `doctor` checks the store, embedding provider, model coverage, and endpoints.
- `health` scores hygiene: contradictions, expired rows, low-confidence share,
  quarantine count, and recall outcomes.
- `diagnostics` reports storage size, per-model vector counts, and index state.

Run `doctor` after changing embedding models. Mixed models mean the semantic
leg only sees part of the store.

## Consolidation

```bash
memos consolidate --dry-run
memos consolidate
memos dream --dry-run
memos dream --schedule daily
```

Consolidation merges near-duplicates, archives stale rows, supersedes decayed
memories (kept as history), and writes cluster summary notes. `dream` adds a
report with merged, superseded, archived, cluster, and contradiction counts.

`--schedule daily` runs in the foreground. For a background job, use cron,
systemd, or Task Scheduler:

```cron
0 3 * * * cd /srv/memos && MEMOS_DB_PATH=/srv/memos/memos.db memos dream --json >> /var/log/memos-dream.log 2>&1
```

Always run `--dry-run` once after upgrading.

### Merge and supersede-confirm

Each pass starts with two stages that use fixed rules and need no LLM:

1. **Merge.** Two memories of the same type are duplicates when their
   normalized content is identical (case, whitespace, quotes, and trailing
   punctuation ignored), or when both have embeddings from the same model with
   cosine similarity at or above **0.95** (`--merge-threshold`). Both texts
   must also agree on negation and on every number, sign included, so
   "standup at 9" never folds into "standup at 10" and "-18°C" never folds
   into "18°C". Image memories merge only when their content digests are
   equal. Their captions are often generated, so they never decide. The memory with the strongest provenance (trust
   score, then importance) becomes the canonical one. It gains the tag union,
   the highest importance, and the summed access count. Folded memories are
   not deleted. They become history (`validTo` set, still visible to
   `searchTemporal`), and a `temporal_precedes` edge links each one to the
   canonical memory. The canonical memory's `metadata.consolidation.merges`
   ledger records the folded ids, each folded memory's source refs
   (`sourcePath`, `url`, provenance, trust), and the exact changes to reverse.
2. **Supersede-confirm.** Write-time contradiction candidates stay
   `unresolved` until this stage reviews them. A pair is confirmed only when
   it is a clear same-fact replacement:
   - the newer memory has a replacement cue ("now", "no longer", "switched
     to", "moved to", "instead of", ...) and the older one does not;
   - its trust is not lower than the older memory's;
   - both statements fill the same slot with a different value: equal-length
     content-word sequences that share a non-empty prefix (subject and
     predicate) and differ only in a trailing run of at most two words. A
     change in the first word ("Alice lives in Paris" vs "Bob now lives in
     Paris") changes who the statement is about, so it is left as
     `subject_mismatch`.

   A retraction ("no longer lives in Paris" after "lives in Paris") also
   counts. A confirmed pair makes the older memory history and marks the pair
   `resolved`. Every other pair stays `unresolved` and is listed with its
   reason (`no_replacement_cue`, `slot_mismatch`, `lower_trust_replacement`,
   ...).

Trust gates come first. Quarantined memories, including writes pending
review, are never candidates for either stage. A memory released from
quarantine keeps its low-trust marker, so it is never folded automatically.
It is reported under "held for review" with the memory it would have merged
into.

`--dry-run` computes the same plan, prints it, and writes nothing to the
database. Every merge and supersession in a real run prints an action id:

```bash
memos consolidate --undo <action-id> --dry-run   # preview
memos consolidate --undo <action-id>
```

Undoing a merge reopens the folded memories and removes the merge edges. It
also takes back what the merge added to the canonical memory: added tags,
added access count, the importance raise, and the ledger entry. Undoing a
supersession reopens the older memory and returns the pair to `unresolved`.
Merges into the same canonical memory are undone newest first. An
out-of-order undo is refused and names the action to undo first.

A merge records its ledger entry as `pending` before it folds anything and
marks it `applied` in the same write that changes the canonical memory. If a
run is interrupted partway, the next pass rolls the half-done merge back
before planning and reports it as `recovered`. `--undo` also accepts its
action id.
The SDK equivalent is `memos.undoConsolidation(actionId)`. Use `--no-merge` or
`--no-supersede` to skip a stage. LLM synthesis of merged clusters is not part
of this pass. The existing cluster-summary stage (`summarizer` hook) is where
it would go.

## Retention

| Control | What it does |
| --- | --- |
| `ttl` on write | Row expires after N seconds |
| `validTo` | Event-time end; row becomes historical |
| `consolidate --older-than` | Archive rows older than N days |
| `consolidate --min-retention` | Supersede rows below a retention score |
| `forget` / `forgetSource` | Hard delete with a tombstone |
| `archive` | Move rows to the archive pool |

Historical rows are still queryable with `searchTemporal`; archive moves are
reversible through the archive API.

## Embeddings

Default is the zero-dependency Model2Vec table (`potion-base-8M`, 256d). For
better recall, configure Ollama, FastEmbed, Voyage, Cohere, or an
OpenAI-compatible endpoint. After a model change:

```bash
memos reindex-embeddings --purge-stale
memos doctor
```

`--purge-stale` deletes vectors from other models first. Without it, mixed
vectors stay in separate model tables and semantic search sees only the
current model.

## Upgrades

1. Read `CHANGELOG.md` for migrations.
2. Back up the database.
3. Install the new version.
4. Run `memos doctor` and `memos health`.
5. Run `memos consolidate --dry-run`.
6. Re-run the MCP compatibility suite if you maintain a client.

The SQLite schema migrates on `init()`. Downgrades are not supported; restore
the backup instead.

## Multi-harness

One database can serve several harnesses. Use `MEMOS_NAMESPACE` to separate
work, or let each harness write to the shared `default` namespace and use tags
for provenance. `memos handoff` builds a brief for the next harness, including
the profile, a token-budgeted pack, lessons, reminders, and health.

## Observability

- `memos stats` reports in-process token savings.
- `memos usage` is the same data through the HTTP API.
- `memos audit` writes a tamper-chain and provenance report.
- `memos eval` measures retrieval against recent memories or a labelled corpus.

There is no external telemetry endpoint. Export the JSON and ship it to your
own monitoring if you need history.

## Incident checklist

1. Stop writers (`SIGTERM` the server, close the CLI).
2. Copy the database, `-wal`, and `-shm` to a safe location.
3. Run `memos audit --json` and `memos doctor --json`.
4. Check `memos quarantine list` for held writes.
5. If a source is compromised, `memos forget-source <source> --dry-run`, then
   run it for real and keep the certificates.
6. Restore from backup if the file is corrupt; do not edit SQLite by hand.
