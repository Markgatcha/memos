# n8n-nodes-memos

An [n8n](https://n8n.io) community node for [MemOS](https://github.com/Markgatcha/memos),
the local-first memory layer for AI agents. Search, store, and health-check
memories from any workflow, or hand the node to an AI Agent as a tool
(`usableAsTool`).

[Installation](#installation) · [Credentials](#credentials) ·
[Operations](#operations) · [Compatibility](#compatibility) ·
[Development](#development)

## Installation

You need a running MemOS HTTP server that n8n can reach:

```bash
pip install mem-os-python
memos-server                          # http://127.0.0.1:7400
# or, from the MemOS repo: docker compose up -d
```

### Self-hosted n8n: from the editor

1. **Settings → Community Nodes → Install**.
2. Enter `n8n-nodes-memos`, accept the risk notice, and install.
3. Add the **MemOS** node to a workflow.

(Community nodes must be enabled: `N8N_COMMUNITY_PACKAGES_ENABLED=true`, the
default for self-hosted n8n.)

### Self-hosted n8n: manual install (or before the package is on npm)

```bash
# build the package from this repo
cd integrations/n8n-nodes-memos
npm install
npm run build

# install it into n8n's custom-extensions folder
mkdir -p ~/.n8n/nodes
cd ~/.n8n/nodes
npm install /path/to/memos/integrations/n8n-nodes-memos
```

Restart n8n. For Docker, mount `~/.n8n` (or install into the container's
`/home/node/.n8n/nodes`) and restart the container.

## Credentials

Create a **MemOS API** credential:

| Field | Default | Notes |
|-------|---------|-------|
| Server URL | `http://localhost:7400` | From n8n in Docker, use `http://host.docker.internal:7400` (or the MemOS service name on a shared Docker network) |
| API Key | empty | Only if the server was started with `MEMOS_API_KEY`; sent as `Authorization: Bearer <key>` |

**Test** calls `GET /health`. A connection error means nothing is listening
at the URL (start `memos-server`, or fix the host/port); a 404 means something
answered but it is not MemOS. `/health` is public on MemOS, so the test checks
reachability, not the API key. A wrong key shows up as `401 Unauthorized` on
the first Search or Store.

## Operations

| Operation | Request | Output items |
|-----------|---------|--------------|
| **Search** | `POST /api/mem/search` with `query`, `limit` | One item per memory: `id`, `content`, `score`, `type`, `tags` (best match first) |
| **Store** | `POST /api/mem/store` with `content` and optional `type`, `tags` (comma-separated), `importance` | The stored memory: `id`, `content`, `type`, `tags` |
| **Health** | `GET /health` | `status`, `service`, `version` |

The JSON workflow in [`../n8n/memos-workflow.json`](../n8n/memos-workflow.json)
keeps working unchanged; it uses plain HTTP Request nodes and needs no
package.

## Compatibility

Built and linted with `@n8n/node-cli` 0.58.8 (n8n nodes API version 1,
strict mode). Targets MemOS 1.6.x servers.

## Development

```bash
npm install
npm run build      # n8n-node build
npm run lint       # n8n-node lint (strict: eslint.config.mjs must stay default)
npm run dev        # n8n-node dev: runs a local n8n with this node loaded
```
