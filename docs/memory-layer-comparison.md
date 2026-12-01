# Memory layers compared: MemOS vs mem0, Zep/Graphiti, Letta, supermemory

An honest, feature-level comparison for choosing a memory layer. Vendor
projects ship monthly; check their docs before quoting numbers. Last verified:
December 2026. MemOS rows describe the MIT-licensed source in this repository.

## The short version

- **MemOS** is a local-first memory *layer*: one SQLite file you own, no cloud,
  no API keys, MIT. It sits beside any agent through MCP, a TypeScript SDK, a
  CLI, or an HTTP API.
- **mem0** is a memory API: extracted facts with embeddings, self-hosted
  library or managed platform. Consolidation ("Dream") is a paid-platform
  feature; the open-source pipeline links related facts but does not resolve
  contradictions.
- **Zep** is a managed context platform built on temporal knowledge graphs;
  **Graphiti** is its open-source engine for self-hosting. Strong when facts
  change and you need which version was true when.
- **Letta** is a stateful agent *runtime* (formerly MemGPT): the agent edits
  its own git-backed memory filesystem. Choose it when you want the agent
  harness, not a memory API.
- **supermemory** is a cloud memory API plus consumer "second brain" apps,
  pitched at one memory following you across chat tools.

They are not drop-in replacements: mem0/Zep/supermemory are services or
libraries your app calls; Letta is the agent itself; MemOS is the store any of
your agents share.

## Feature matrix

| | MemOS | mem0 | Zep / Graphiti | Letta | supermemory |
| --- | --- | --- | --- | --- | --- |
| Deployment | Local file, self-hosted | Library or managed cloud | Managed cloud; Graphiti self-hosted | Self-hosted or cloud | Cloud |
| Cost model | Free, MIT, no tier | OSS lib + paid platform | Paid platform; Graphiti OSS | OSS + paid cloud | Freemium |
| Unit of memory | Typed nodes with provenance tiers | Extracted facts + linked entities | Episodes, entities, facts with validity windows | Memory blocks in a git-backed FS | Documents/facts |
| Temporal model | `validFrom`/`validTo`, point-in-time search, bitemporal hash-chained ledger | History log | Validity timestamps on facts | Git history | Timestamps |
| Contradiction handling | `contradicts` edges, supersession, quarantine review queue | Linked memories; resolution is platform-side (paid) | Validity windows | Agent decides | Undocumented |
| Consolidation | Dedupe, archive, cluster summaries, decay — local, no LLM required | "Dream" merge/supersede/synthesis on paid tiers | Graph maintenance | Agent-driven | Undocumented |
| Retrieval | FTS5 + embeddings fused, relevance-gated | Vector search + filters | Graph traversal + search | File reads + root memories | Vector search |
| Token budgeting | Context packs with token budgets and citations | You assemble the prompt | Context assembly | Root memories pinned in prompt | You assemble the prompt |
| Write gating | Quarantine queue, provenance trust scores, memory-poisoning review UX | None in OSS pipeline | None documented | None | None |
| Data ownership | Single SQLite file: encrypt, export, delete; for backups use `memos backup` with writers stopped, or copy the file together with its `-wal`/`-shm` companions — a bare copy of a live WAL database can miss committed writes | Platform-held or your vector store | Platform-held (Zep cloud); your own store when self-hosting Graphiti | Local files | Cloud-held; `./.supermemory` in local mode |
| Interfaces | TS SDK, CLI, MCP, HTTP API, desktop app (preview) | Python/TS SDK, API, MCP | API, SDK | Agent runtime, API | API, MCP, apps |
| Offline operation | Yes, fully | Library yes; platform no | No (Zep cloud); yes self-hosting Graphiti | Yes self-hosted | Partial — `supermemory local` mode |

## Where each wins

**Choose MemOS when** you want memory that no vendor can see, price, or
deprecate; when several different harnesses (Claude Code, Cursor, Codex, …)
should share one memory; when you need auditable writes (quarantine,
provenance) rather than trusting extraction; or when you want consolidation
without a subscription.

**Choose mem0 when** you want a managed, low-ops memory API and are fine with
extraction deciding what is stored.

**Choose Zep/Graphiti when** your domain is business data where facts change
over time and point-in-time correctness across a large graph matters more
than local control.

**Choose Letta when** you want a long-lived stateful agent, not a memory
component — the memory is inseparable from the runtime.

**Choose supermemory when** you want a consumer-grade cross-app "second brain"
more than infrastructure you operate.

## Porting between them

MemOS imports ChatGPT and Claude exports with
`memos import-external <file> --source auto|chatgpt|claude`, and exports with
`memos export --format json|markdown|obsidian` (see the
[CLI reference](reference/cli.md)). The file is yours, so migration out is
trivially possible — deliberately.

---

*Corrections welcome: this page is versioned with the repo; open an issue if a
vendor row is stale or wrong.*
