# MemOS in any agentic harness

MemOS ships as a **plain stdio MCP server** — the one integration surface
that Claude Code, Cursor, Windsurf, Cline, OpenCode, Codex CLI, Gemini CLI,
and every other MCP-capable harness already speak. One command, all 40
tools (12 in the default core set), all data in local SQLite.

```
npx -y @mem-os/sdk mcp
```

The server speaks MCP `2026-07-28` (with a legacy-2025 handshake fallback)
and starts with `semanticSearch`, `namespaces` and context injection
enabled. Registration is one line everywhere:

| Harness | Command / file |
|---|---|
| **Claude Code** | `claude mcp add memos -s user -- npx -y @mem-os/sdk mcp` — or `memos connect claude-code --write` to check a project `.mcp.json` into the repo — or install as a plugin (below) |
| **Cursor** | `memos connect cursor --write` → writes `~/.cursor/mcp.json` |
| **Windsurf** | `memos connect windsurf --write` → writes `~/.codeium/windsurf/mcp_config.json` |
| **Cline** | merge the `mcpServers` entry into Cline's MCP settings JSON |
| **OpenCode** | `memos connect opencode --write` → writes `./opencode.json` |
| **Codex CLI** | `memos connect codex --write` → appends to `~/.codex/config.toml` |
| **Gemini CLI** | `memos connect gemini --write` → writes `~/.gemini/settings.json` |
| **Anything else** | `memos connect generic` — prints the `mcpServers` JSON shape |

Workflow platforms use the HTTP API instead of MCP:

| Platform | Connector |
|---|---|
| **Dify** | Import [`integrations/dify/memos-openapi.yaml`](https://github.com/Markgatcha/memos/blob/main/integrations/dify/memos-openapi.yaml) as a custom tool |
| **n8n** | Install the [`n8n-nodes-memos`](https://github.com/Markgatcha/memos/tree/main/integrations/n8n-nodes-memos) community node (Search / Store / Health), or import [`integrations/n8n/memos-workflow.json`](https://github.com/Markgatcha/memos/blob/main/integrations/n8n/memos-workflow.json) |
| **Open WebUI** | Paste [`integrations/openwebui/memos_tool.py`](https://github.com/Markgatcha/memos/blob/main/integrations/openwebui/memos_tool.py) into Workspace → Tools (see below) |

`memos connect <target>` always *prints* the exact config first; add
`--write` to write the file (add `--force` to overwrite). A custom store
location travels as `--db <path>` / `MEMOS_DB_PATH`; embedding settings
travel as `MEMOS_EMBEDDING_*` env vars and are forwarded into the config
entry automatically.

## Open WebUI

[`integrations/openwebui/memos_tool.py`](https://github.com/Markgatcha/memos/blob/main/integrations/openwebui/memos_tool.py)
is a single-file Open WebUI tool (standard library plus the `pydantic` Open
WebUI already ships) with three functions for the model:

- `search_memories(query, limit)` — returns matches with their memory id and
  score, and emits each as an Open WebUI citation;
- `store_memory(content, memory_type)` — saves a fact or preference;
- `memory_health()` — server status, version, and memory count.

Run `memos-server` (or `docker compose up -d`), paste the file into
**Workspace → Tools → +**, and set the `MEMOS_URL` valve (default
`$MEMOS_URL` or `http://localhost:7400`; from Open WebUI in Docker use
`http://host.docker.internal:7400`). If the server is down the tools return
a readable "not reachable, start it with `memos-server`" message instead of
a traceback. Install steps and a transcript:
[`integrations/openwebui/README.md`](https://github.com/Markgatcha/memos/blob/main/integrations/openwebui/README.md).

## `memos doctor`

One command health-check for the whole stack — run it before blaming
retrieval:

```bash
memos doctor
```

It reports: store counts and DB size, per-model embedding counts (mixed
models mean the semantic leg is only seeing a subset), partial embedding
coverage (→ `memos reindex-embeddings`), whether the configured embedding
endpoint is reachable, a live semantic-search probe, and rerank endpoint
health when `MEMOS_RERANK_URL` is set. `--json` emits the full report.

## Token budget

The MCP server is token-lean by default:

- `memos_context_pack` serializes as **toon-compact** (~70% fewer tokens
  than JSON, identical information). Pass `format: "json"` for
  human-readable output.
- `memos_search` accepts **`compact: true`** — trimmed results
  (id, content, score, type, tags) instead of full node objects.
- Context packs additionally elide summaries that restate their content
  and can drop paraphrase duplicates (`semanticDedup: true`).

## Memory tuning

The SQLite adapter keeps parsed vectors in an in-process cache (default
25,000 vectors ≈ 100MB at 1024 dims) so repeat queries skip the BLOB
fetches entirely. Constrain it on memory-tight hosts:

```json
{ "storageOptions": { "vectorCacheEntries": 5000 } }
```

## Claude Code plugin

This repo is also a **Claude Code plugin marketplace**. Inside Claude Code:

```
/plugin marketplace add Markgatcha/memos
/plugin install memos@memos-marketplace
```

The plugin bundles:

- the **MCP server** (`.mcp.json` — the same `npx -y @mem-os/sdk mcp`
  stdio server; tools appear as `mcp__memos__*`),
- `/memos` and `/recall` **slash commands** (status + token-budgeted
  recall),
- the **memos-memory skill** that teaches the agent when to store durable
  facts, when to recall before answering, and how to supersede outdated
  memories instead of duplicating them.

Prefer no plugin? `claude mcp add` gives you the same server without the
commands and skill.

## Full capability surface (21 MCP tools)

| Tool | What it does |
|---|---|
| `memos_store` | Persist a durable memory (type, tags, TTL, namespace) |
| `memos_search` | Hybrid FTS + semantic search with RRF fusion |
| `memos_retrieve` / `memos_forget` | Fetch or delete one memory by ID |
| `memos_link` | Link two memories (typed edges) |
| `memos_graph` | Full node + edge graph |
| `memos_context` | Graph-neighbour context around one memory |
| `memos_context_pack` | **Token-budgeted, relevance-ranked slice for prompt injection** (TOON / TOON-compact output, semantic dedup) |
| `memos_search_temporal` | Query memories valid at a past point in time |
| `memos_set_validity` / `memos_supersede` | Time-window a fact, mark it historical, link its replacement |
| `memos_set_trust` | Weight a memory's trust (affects hybrid ranking) |
| `memos_quarantine_release` | Review and release a write-gate-quarantined memory back into recall |
| `memos_extract_facts` | Local rule-based fact extraction from conversation messages |
| `memos_diagnostics` | Coverage / counts / embedding health report |
| `memos_reindex` | Re-embed the whole store after a model switch |
| `memos_consolidate` | Offline maintenance pass: merge duplicates, archive stale, decay old |
| `memos_usage` | Token-savings telemetry (packs built, injected vs naive baseline) |
| `memos_history` | Version timeline for one memory: supersedes, superseded-by, derived notes |
| `memos_revert` | Revert a memory to its previous version (natural-language supported) |
| `memos_reminders` | List scheduled event reminders (poll for due ones) |

## Optional: real embeddings

Out of the box the MCP server uses the deterministic local-hash embedder
(zero deps). To run the Liquid LFM2.5-Embedding-350M model locally through
llama.cpp (see `docs/benchmark-comparison.md` for the full recipe):

```bash
llama-server -m LFM2.5-Embedding-350M-BF16.gguf --embedding \
  -c 2048 -b 2048 -ub 1024 --parallel 4 -ngl 99 -fa on --port 8080
```

```bash
export MEMOS_EMBEDDING_PROVIDER=openai-compatible
export MEMOS_EMBEDDING_BASE_URL=http://127.0.0.1:8080/v1
export MEMOS_EMBEDDING_MODEL=LFM2.5-Embedding-350M-BF16
export MEMOS_EMBEDDING_DIMENSIONS=1024
export MEMOS_EMBEDDING_QUERY_PREFIX="query: "
export MEMOS_EMBEDDING_DOCUMENT_PREFIX="document: "
```

Then restart the harness. Existing memories keep working; new and updated
ones get 1024-d vectors. To rebuild vectors for everything, run
`memos reindex-embeddings --purge-stale` against the same database.

### GPU alternative: sentence-transformers server

If you have a GPU and prefer the HuggingFace model directly over a
GGUF conversion, the repo ships `scripts/embed-server.py` — a minimal
OpenAI-compatible embedding server on sentence-transformers (CUDA/ROCm when
available, CPU fallback otherwise). AMD GPUs work via the ROCm torch build
(Linux only):

```bash
pip install sentence-transformers
# NVIDIA:
pip install torch
# AMD (Linux):
pip install torch torchvision --index-url https://download.pytorch.org/whl/rocm6.4

python scripts/embed-server.py --model BAAI/bge-base-en-v1.5 --port 8081
```

```bash
export MEMOS_EMBEDDING_PROVIDER=openai-compatible
export MEMOS_EMBEDDING_BASE_URL=http://127.0.0.1:8081/v1
export MEMOS_EMBEDDING_MODEL=BAAI/bge-base-en-v1.5
export MEMOS_EMBEDDING_DIMENSIONS=768
```

The `MEMOS_EMBEDDING_MODEL` value must match the model the server loads —
MemOS only compares vectors produced by the same model.
