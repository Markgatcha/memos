# MemOS tool for Open WebUI

A drop-in [Open WebUI](https://openwebui.com) tool that gives any model
long-term memory backed by a local MemOS server. One file, standard library
only (plus `pydantic`, which Open WebUI already ships).

| Tool | What the model can do |
|------|-----------------------|
| `search_memories(query, limit)` | Recall memories; every hit carries its memory id and score, and is emitted as an Open WebUI citation |
| `store_memory(content, memory_type)` | Save a fact or preference (`metadata.source = "openwebui"`) |
| `memory_health()` | Check the server and report how many memories it holds |

## Install

1. **Run MemOS.** On the machine (or network) Open WebUI can reach:

   ```bash
   pip install mem-os-python
   memos-server              # HTTP API on http://localhost:7400
   ```

   Or with Docker: `docker compose up -d` from the MemOS repo.

2. **Add the tool.** In Open WebUI open **Workspace → Tools → +**, paste the
   contents of [`memos_tool.py`](memos_tool.py), and save.

3. **Point it at MemOS.** Click the tool's gear icon (Valves):

   | Valve | Default | Notes |
   |-------|---------|-------|
   | `MEMOS_URL` | `$MEMOS_URL` or `http://localhost:7400` | From Open WebUI in Docker, use `http://host.docker.internal:7400` |
   | `MEMOS_API_KEY` | `$MEMOS_API_KEY` | Only if the server was started with `MEMOS_API_KEY` |
   | `MAX_RESULTS` | `5` | Memories per search |
   | `TIMEOUT_SECONDS` | `10` | Per request |

4. **Enable it for a model.** Workspace → Models → (model) → Tools → tick
   **MemOS Memory**, or enable it per chat from the **+** menu. Models with
   native function calling work best.

## Transcript

Output of the three tools against a real `memos-server` 1.6.27 (captured
while testing this integration; ids are from that run):

```text
>>> store_memory("I take my coffee with oat milk, no sugar", "preference")
Stored memory [mem:2badf243-220d-4f43-a199-30226e6f5526]: I take my coffee with oat milk, no sugar

>>> store_memory("My sister Maya lives in Lisbon")
Stored memory [mem:436254cd-69ba-4d59-8ce8-c780b5ed3e67]: My sister Maya lives in Lisbon

>>> search_memories("how do I like my coffee?", 2)
Memories matching "how do I like my coffee?" (cite as [mem:<id>]):
1. I take my coffee with oat milk, no sugar [mem:2badf243-220d-4f43-a199-30226e6f5526] (type: preference, score: 0.804)

>>> memory_health()
MemOS 1.6.27 at http://127.0.0.1:7411: status ok, 3 memories stored.
```

The search also emitted one citation event, shown in the chat as
`MemOS mem:2badf243-… (score 0.80)`.

When the server is down, every tool returns a message instead of raising:

```text
MemOS is not reachable at http://localhost:7400 (...). Start it with `memos-server`
(pip install mem-os-python), or point the MEMOS_URL valve at a running server.
From a Docker container, use http://host.docker.internal:7400.
```

## Security

Requests go only to `MEMOS_URL`; link-local and cloud-metadata addresses are
refused after DNS resolution (the same SSRF guard as the Python adapters).
Loopback and private addresses are allowed because MemOS is meant to run on
your own machine or LAN. Set `MEMOS_API_KEY` on the server if it listens on
anything other than localhost.
