# FAQ

Answers to the questions people ask before choosing a memory layer,
including how MemOS compares with Mem0, Zep, Supermemory, and Living Brain,
and when you should **not** use MemOS.

## What is MemOS?

A local-first memory layer for AI agents. Memories live in one SQLite file
on your disk; you reach them through a TypeScript SDK and CLI, an MCP server
(stdio or Streamable HTTP), a Python HTTP server, or framework adapters
(OpenAI, Anthropic, Vercel AI SDK, LangGraph.js, LlamaIndex, LangChain,
CrewAI, Pydantic AI, Ollama). It is MIT-licensed with no paid tier, and it
needs no API key or network access to run.

## How does MemOS compare with Mem0, Zep, Supermemory, and Living Brain?

The table below is a snapshot, not a ranking. Competitor cells come from
the vendors' own public pages, **accessed 2026-11-30**; follow the numbered
source to check a claim, because pricing and plans change often. A cell
reads `unknown` when we found no public source for it, not when we believe
the answer is "no".

| | MemOS | Mem0 | Zep | Supermemory | Living Brain |
|---|---|---|---|---|---|
| **Deployment** | Local library, CLI, MCP server, Python HTTP server, Docker | Library, self-hosted server, or managed cloud [1] | Managed cloud; your VPC (BYOC) on Enterprise [3][4] | Hosted platform; free local binary up to 10,000 documents; own cloud on Scale/Enterprise [6][7] | Hosted API and Workspace; customer-cloud / on-prem / air-gapped on Business [9] |
| **License** | MIT | Apache-2.0 for the open-source library and server [1]; cloud platform proprietary | Graphiti (the engine) Apache-2.0 [5]; Zep Cloud proprietary | Repo (SDKs, MCP server, plugins) MIT; server binary "is not open source" [7] | unknown (no public source code found) |
| **Price** | Free | Free and Custom plans; no numeric prices published [2] | Free 10,000 credits/month; Flex $125/mo; Flex Plus $375/mo; Enterprise custom [4] | Free $0; Pro $19/mo; Max $100/mo; Scale $399/mo; Enterprise custom [6] | API $8 per 1M input + $0.50 per 1M output tokens; Workspace $99/mo; Business custom [9] |
| **Data location** | A SQLite file on your machine | Your infrastructure (self-hosted) or Mem0 cloud; cloud region unknown [1][2] | Zep Cloud or your VPC; EU DPAs offered; region unknown [4] | Supermemory cloud, your machine (local binary), or your cloud on Scale+ [6] | Living Brain cloud ("standard policy" residency) unless Business [9] |
| **MCP** | Yes (stdio + Streamable HTTP) | Yes, hosted MCP server [2a] | Yes [3]; Graphiti ships an MCP server [5] | Yes, `mcp.supermemory.ai` [7a] | Yes ("API, SDK, MCP") [8] |
| **Graph** | Typed edges between memories | "Graph memory (entity linking)" on the Custom plan [2] | Context graphs [5] | Embedded "graph engine" (self-host docs) [7a] | unknown |
| **Temporal validity** | `validFrom` / `validTo` per memory, bitemporal edges, supersede history | unknown | Graphiti: "explicit bi-temporal tracking with automatic fact invalidation" [5] | States it "handles temporal changes, contradictions, and automatic forgetting" [7a]; validity semantics not documented there | unknown |
| **Trust / provenance** | Provenance tiers, trust scores, write-gate quarantine, tamper-evident log | unknown | Graphiti: every fact traces back to its source episodes [5] | unknown | unknown |
| **Audit / export** | `memos audit` report; `memos export` to JSON, Markdown, Obsidian; `memos backup` | unknown | unknown | unknown | Markdown export; "audit and operational logging" listed on API and Workspace [9] |

Sources (all accessed 2026-11-30):

1. Mem0 README, deployment options and license: <https://github.com/mem0ai/mem0>
2. Mem0 pricing: <https://mem0.ai/pricing> · 2a. Mem0 MCP server docs: <https://docs.mem0.ai/platform/mem0-mcp>
3. Zep README ("Agents connect to Zep through MCP or the Zep SDKs"): <https://github.com/getzep/zep>
4. Zep pricing (plans, BYOC, EU DPAs, SOC 2 Type II): <https://www.getzep.com/pricing>
5. Graphiti README (Zep vs Graphiti, bi-temporal tracking, episodes, MCP server, Apache-2.0): <https://github.com/getzep/graphiti>
6. Supermemory pricing: <https://supermemory.ai/pricing.md>
7. Supermemory self-hosting ("The server binary is not open source"): <https://supermemory.ai/docs/self-hosting/overview> · 7a. Supermemory README (MCP endpoint, memory features, graph engine): <https://github.com/supermemoryai/supermemory>
8. Living Brain: <https://livingbrain.com/>
9. Living Brain pricing (plans, deployment, residency, export, audit): <https://livingbrain.com/pricing>

Two things the table does not show. Zep's pricing page states it is
SOC 2 Type II certified [4]; MemOS has no certification because there is no
MemOS service to certify, so your own controls apply. And the hosted
products include ingestion connectors and multimodal pipelines that MemOS
does not have (see [MemOS vs Supermemory](memos-vs-supermemory.md)).

## What about benchmark numbers?

Compare like with like. Two very different things are both called
"accuracy":

- **Retrieval Hit@k** asks whether the evidence for a question appears in
  the top *k* retrieved items. It is scored against gold evidence IDs: no
  reader model, no judge, deterministic, and cheap to reproduce. MemOS's
  published numbers are this kind (for example 99.4% Hit@20 on the
  LongMemEval-S full 500, with commands and artifacts in
  `benchmarks/README.md`). Hit@k says nothing about whether an LLM then
  answers correctly, and it inflates as *k* grows: at `top_k` near the size
  of the corpus it measures reading comprehension, not memory.
- **End-to-end judged accuracy** has a reader model answer from the
  retrieved context and an LLM judge grade the answer. It is closer to what
  users feel, but it moves with the reader model, the judge model, and the
  judge prompt; prompt changes alone have shifted the same answers by 40+
  points, and the standard LoCoMo judge accepts a large share of
  intentionally wrong but on-topic answers.

So a 99% Hit@20 and a 92% judged accuracy are not comparable numbers, and
neither is a ranking. Living Brain's site reports 92.2% judged accuracy on
LoCoMo (1,540 questions) and qualifies it in its own words: "Benchmark note:
Results are from internal evaluations." [8] The
[open benchmark leaderboard](benchmark-leaderboard.md) keeps the two tracks
separate, requires the harness and per-question artifacts, and lists
harness-less claims in a separate claims register.

## When should I not use MemOS?

MemOS is a library and a single-node server you run yourself. Choose
something else when:

1. **You need hosted, multi-tenant memory for an end-user product.** MemOS
   gives you namespaces and user/agent/run scopes inside one store, but no
   managed service, per-tenant billing, or horizontal scaling. A hosted
   platform (Mem0 cloud, Zep, Supermemory) is less work.
2. **You need a managed SLA, support contract, or compliance attestation.**
   There is no MemOS company to sign a DPA, carry an SLA, or hold a SOC 2
   report. If procurement requires those, use a vendor that offers them
   (Zep's pricing page, for example, lists SOC 2 Type II [4]).
3. **Your users are not technical.** MemOS is driven from code, a CLI, MCP
   configuration, or a desktop explorer. There is no consumer app, no
   account system, and no one-click sync across devices for non-developers.
4. **You need ingestion connectors or multimodal pipelines out of the box**
   (Google Drive, Gmail, Notion, OCR, video). MemOS ingests local files and
   text; connectors are your code.
5. **You need a large shared graph database.** MemOS is SQLite on one
   machine. For a graph shared by many services at high write concurrency,
   a server database (for example Graphiti on Neo4j or FalkorDB [5]) fits
   better.

## Does MemOS send my data anywhere?

Not by default. The default embedding model runs locally and the database
is a file you own. Data leaves the machine only if you configure a remote
embedding provider (OpenAI-compatible, Voyage, Cohere, a remote Ollama) or
expose the HTTP/MCP server on a network, in which case set `MEMOS_API_KEY`.
See the [security model](security-model.md).

## Can I move my memories out?

Yes. `memos export --format json|markdown|obsidian` writes everything,
`memos backup` copies the database, and the database itself is a standard
SQLite file. `memos audit` produces an auditable report of the store,
including the tamper-evident log.
