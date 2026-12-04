# Privacy: what diagnostics collect

**We can't see your memories, and the diagnostics can't either.**

MemOS has no telemetry and no automatic crash upload. Diagnostics run on
your machine and write only to your terminal or to files you choose. Nothing
on this page leaves your machine unless you send it yourself.

| Tool | Output goes to | Network | Memory content |
| --- | --- | --- | --- |
| `memos doctor` | Your terminal | None (`--network` opts in to endpoint probes) | Never. It reports counts only |
| Crash reports | `~/.memos/crash-reports/` (or `MEMOS_CRASH_DIR`) | None | Possible. See [Crash reports](#crash-reports) |
| `memos support-bundle` | The file you name with `--output` | None | Never. It is built from a fixed allowlist |

## How the support bundle stays clean

The bundle is not redacted after it is built. It is assembled from a fixed
allowlist, and every value comes from one of these sources:

- a number, such as a row count or a file size
- a boolean
- a fixed set of words, such as `pass`, `warn`, `fail`, or `wal`
- a static catalogue that ships with MemOS, such as error-code summaries

No code path copies a string from your store, your config, your
environment, or a crash report into the bundle. As a second guard, the
writer walks the finished bundle and refuses to write any field that is
missing from the allowlist. The test suite seeds a store, its path, the
config, the environment, and a crash report with canary strings, then fails
if any canary appears in the bundle.

## Support bundle field inventory

`memos support-bundle` prints this exact list before it writes anything.

| Field | Contents |
| --- | --- |
| `schema` | Bundle format version (`memos.support-bundle.v1`) |
| `generatedAt` | Build time (UTC, ISO 8601) |
| `versions.cli`, `versions.sdk` | MemOS version |
| `versions.node` | Node.js version |
| `os.platform`, `os.release`, `os.arch` | OS family, kernel release number, and CPU architecture |
| `store.present`, `store.encrypted` | Whether the store exists and whether it is encrypted at rest |
| `store.schemaUserVersion`, `store.schemaColumns` | SQLite `user_version`, and the number of expected columns present (for example `23/23`) |
| `store.integrity` | `ok`, `failed`, or `skipped` |
| `store.journalMode` | SQLite journal mode |
| `store.dbBytes`, `store.walBytes`, `store.storeDirBytes`, `store.freeBytes` | Sizes in bytes |
| `counts.memories`, `counts.edges`, `counts.quarantined` | Row counts |
| `counts.byProvenance.*` | Memories per provenance tier (`user-verified`, `user`, `tool-output`, `chat`, `imported`, `other`) |
| `counts.byType.*` | Memories per type (`fact`, `preference`, `context`, `relationship`, `entity`, `custom`, `other`) |
| `config.envVarNames` | Names of recognised `MEMOS_*` variables that are set. Values are never included |
| `config.unknownEnvVarCount` | How many unrecognised `MEMOS_*` variables are set. Their names are not included |
| `config.projectConfigKeys`, `config.fileConfigKeys` | Documented top-level keys present in `.memos.json` and `~/.memos/config.json`. Values are never included |
| `checks[].id`, `checks[].status`, `checks[].code` | Each doctor check's name, its status, and its `MEMOS-E1xx` code |
| `recentErrors[].code`, `recentErrors[].summary` | Error code of up to 10 recent crash reports, plus that code's summary from the catalogue. The original message is not included |
| `recentErrors[].at`, `recentErrors[].command` | When the error happened, and the CLI command name if it is a known command |

## Never included

- Memory content, summaries, titles, tags, metadata, namespaces, or entity
  names.
- File paths of any kind, including the store path, your home directory, and
  the working directory. User names and host names are also excluded.
- Environment variable values, including API keys and `MEMOS_KEY`.
- Config values from `.memos.json` or `~/.memos/config.json`.
- Embedding provider names, model names, and endpoint URLs.
- Error messages, stack traces, command arguments, or crash-report context.

## `memos doctor`

The doctor runs locally and makes no network calls. It opens the store
read-only and never creates or migrates it. It checks the store, the schema,
`PRAGMA integrity_check`, the WAL, disk usage, and memory counts. It also
validates config and environment variable names, and runs an MCP handshake
against a throwaway in-memory server. Its terminal output can show your store
path and the names of unrecognised `MEMOS_*` variables. That output stays in
your terminal unless you copy it somewhere.

`memos doctor --network` opts in to probing the embedding and rerank
endpoints you configured. The semantic probe sends the fixed query
`doctor connectivity probe`, and never sends a memory.

## Crash reports

When a CLI command fails, MemOS writes a JSON crash report to
`~/.memos/crash-reports/` and keeps it on your disk. Secrets such as API
keys and tokens are redacted. The report can still contain the failing
command's arguments and error message, and those can quote memory text. For
that reason, `memos support-bundle` copies only the error code, the
timestamp, and the command name from each report. You can delete the
directory at any time.

## Opt-in only

MemOS never sends diagnostics on its own. To share a bundle, run
`memos support-bundle --output bundle.md`, read the file, and attach it to an
issue yourself. The file is plain Markdown, or JSON if `--output` ends in
`.json`.
