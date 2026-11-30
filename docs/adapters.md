# Adapters

Adapters bridge MemOS with AI frameworks. They handle memory retrieval (injecting context before a model call) and memory storage (extracting facts from conversations).

## Available adapters

| Adapter | Import | Framework | Language |
|---------|--------|-----------|----------|
| OpenAI | `@mem-os/sdk/openai` | OpenAI Chat Completions | TypeScript |
| Anthropic | `@mem-os/sdk/anthropic` | Anthropic Messages | TypeScript |
| Vercel AI SDK | `@mem-os/sdk/vercel` | Vercel AI SDK v5+ (`ai`) | TypeScript |
| LangGraph.js | `@mem-os/sdk/langgraph` | LangGraph JS 1.x `BaseStore` | TypeScript |
| LlamaIndex.TS | `@mem-os/sdk/llamaindex` | `@llamaindex/core` 0.6 memory blocks | TypeScript |
| Ollama | `adapters/ollama.py` | Ollama | Python |
| LangChain | `adapters/langchain.py` | LangChain | Python |
| CrewAI | `adapters/crewai.py` | CrewAI | Python |
| Pydantic AI | `memos.adapters.pydantic_ai` | Pydantic AI 2.x | Python |
| LlamaIndex | `memos.adapters.llamaindex` | `llama-index-core` 0.14 | Python |

The TypeScript adapters have **no hard dependency** on their framework —
they emit structurally compatible tool/message shapes, so you only install
the framework you actually call. The Python adapters talk to a running
MemOS HTTP server rather than the Node SDK.

## Ollama adapter

Automatic memory for Ollama chat completions. Memories are injected into the system prompt and user messages are optionally stored as new memories.

### Installation

```bash
# From the repo root (the Python package installs from source)
pip install -e ".[ollama]"
# Make sure Ollama and MemOS server are running
```

### Usage

```python
from memos.adapters.ollama import OllamaMemory

# Create adapter
chat = OllamaMemory(model="llama3")
await chat.init()

# Chat — memories are automatically injected and extracted
response = await chat.chat("I prefer dark mode in all my apps")
# → MemOS stores "I prefer dark mode in all my apps" as a memory

response = await chat.chat("What theme do I like?")
# → MemOS retrieves the dark mode memory and injects it into context
# → Model responds: "You prefer dark mode."

# Manual memory operations
chat.remember("User's name is Alice", type="fact")
results = chat.recall("user name")
chat.forget(some_memory_id)

# Stream responses
async for token in chat.chat_stream("Tell me a story"):
    print(token, end="")
```

### Configuration

```python
from memos.adapters.ollama import OllamaMemory, OllamaConfig

config = OllamaConfig(
    base_url="http://localhost:11434",  # Ollama server
    model="llama3",  # Model name
    memos_url="http://localhost:7400",  # MemOS server
    max_context_memories=5,  # Max memories in system prompt
    auto_store=True,  # Auto-store user messages
    store_threshold=20,  # Min message length to store
)

chat = OllamaMemory(config=config)
```

## LangChain adapter

Drop-in `BaseMemory` implementation for LangChain chains and agents.

### Installation

```bash
# From the repo root
pip install -e ".[langchain]"
```

### Usage

```python
from langchain_openai import ChatOpenAI
from langchain.chains import ConversationChain
from memos.adapters.langchain import MemOSMemory

# Create memory
memory = MemOSMemory()

# Use with any LangChain chain
chain = ConversationChain(llm=ChatOpenAI(), memory=memory)

result = chain.invoke({"input": "I prefer dark mode"})
result = chain.invoke({"input": "What theme do I like?"})
# → Chain recalls "dark mode" from MemOS

# Manual operations
memory.remember("User's name is Alice", type="fact")
results = memory.recall("user name")
memory.forget(some_memory_id)
```

### Configuration

```python
memory = MemOSMemory(
    memos_url="http://localhost:7400",
    max_context_memories=5,
    auto_extract_facts=True,
    min_message_length=15,
    return_messages=True,  # Return BaseMessage objects or strings
)
```

## Pydantic AI adapter

Persistent memory for [Pydantic AI](https://ai.pydantic.dev) agents. One
`FunctionToolset` carries three memory tools and a dynamic instruction that
injects memories relevant to the run's prompt, bounded by a token budget.

### Installation

```bash
pip install "mem-os-python[pydantic-ai]"
memos-server   # the adapter talks to the MemOS HTTP API on :7400
```

### Usage

```python
from pydantic_ai import Agent
from memos.adapters.pydantic_ai import MemOSPydanticMemory

memory = MemOSPydanticMemory(token_budget=400)
agent = Agent("openai:gpt-4o", toolsets=[memory.toolset])

agent.run_sync("Remember that I prefer dark mode.")
print(agent.run_sync("Which theme do I like?").output)
```

| Tool | What it does |
|------|--------------|
| `search_memories` | Recall memories (`id`, `content`, `type`, `tags`, `score`) |
| `store_memory` | Persist a fact or preference (`metadata.source = "pydantic_ai"`) |
| `forget_memory` | Delete a memory by id |

Before each model request the toolset's instruction searches MemOS for the
prompt and adds a block of `- [type] content [mem:<id>]` lines in relevance
order, stopping before the block would exceed `token_budget` (estimated the
same way as the TypeScript `estimateTokens`). If nothing matches, or the
server is unreachable, no block is added and the run continues with the
tools alone. HTTP calls run in a worker thread, and importing or
constructing the adapter makes no network call.

### Configuration

```python
memory = MemOSPydanticMemory(
    "http://localhost:7400",  # default: $MEMOS_URL
    api_key=None,             # default: $MEMOS_API_KEY (sent as a Bearer token)
    token_budget=600,         # max estimated tokens in the injected block
    max_memories=8,           # memories considered per block / default search limit
    min_score=0.0,            # drop recalled memories scoring below this
    inject_context=True,      # False = tools only
)
```

## LlamaIndex adapter (Python)

Persistent memory for [LlamaIndex](https://docs.llamaindex.ai) chat engines
and agents, over the MemOS HTTP API (tested with `llama-index-core` 0.14.26).

### Installation

```bash
pip install "mem-os-python[llamaindex]"
memos-server
```

### Usage

`MemOSMemory` is a `BaseMemory`, so it goes anywhere LlamaIndex accepts
`memory=`:

```python
from llama_index.core.chat_engine import SimpleChatEngine
from llama_index.llms.openai import OpenAI
from memos.adapters.llamaindex import MemOSMemory

memory = MemOSMemory(session_id="alice")
chat = SimpleChatEngine.from_defaults(llm=OpenAI(model="gpt-4o"), memory=memory)

chat.chat("I always take my coffee with oat milk")
print(chat.chat("How do I take my coffee?"))  # recalled from MemOS
```

| Method | Behaviour |
|--------|-----------|
| `put(message)` | Appends to the chat buffer; user messages of at least `min_message_length` characters are stored in MemOS |
| `get(input=None)` | Returns the buffer, led by a system message of memories relevant to `input` (or the latest user message) |
| `get_all()` | The buffer only |
| `set(messages)` | Replaces the buffer (no MemOS write) |
| `reset()` | Clears the buffer; stored memories are kept |
| `remember` / `recall` / `forget` | Direct store / search / delete |

For LlamaIndex's newer `Memory` class, use the long-term block instead:
user turns flushed out of short-term memory are stored in MemOS, and
relevant memories are rendered into the `<memos>` section of the memory
template.

```python
from llama_index.core.memory import Memory
from memos.adapters.llamaindex import MemOSMemoryBlock

memory = Memory.from_defaults(session_id="alice", memory_blocks=[MemOSMemoryBlock()])
```

Both read `MEMOS_URL` / `MEMOS_API_KEY`, pass the same SSRF guard as the
other Python adapters, accept an optional `token_budget` for the recalled
block, and raise `ConnectionError` with a start-the-server hint when MemOS
is not running.

## Vercel AI SDK adapter

Memory tools and context injection for the [Vercel AI SDK](https://ai-sdk.dev)
(`ai` package, v5+). Exposes MemOS as AI SDK tools plus a system-prompt
context builder.

### Installation

```bash
npm install @mem-os/sdk ai
```

### Usage

```ts
import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { createVercelMemory } from "@mem-os/sdk/vercel";

const { plugin } = await createVercelMemory({ dbPath: "./my-app.db" });

const { text } = await generateText({
  model: openai("gpt-4o"),
  tools: plugin.tools,
  prompt: "What theme do I prefer?",
});
```

`plugin.tools` exposes three tools, already in AI SDK 5 shape
(`description` / `inputSchema` / `execute` — v4's `parameters` is gone):

| Tool | What it does |
|------|--------------|
| `search_memories` | Recall relevant facts and preferences before answering |
| `store_memory` | Persist a durable fact the model decided to keep |
| `forget_memory` | Delete a memory by id |

Schemas are real Zod schemas (`zod` is already a MemOS dependency), so the
SDK validates model-generated arguments before `execute` runs — a malformed
tool call is rejected rather than reaching your memory store.

### Injecting context instead of tools

Some prompts are better served by context than by tool calls. Build a
system-prompt block with `getMemoryContext`, which optionally extracts and
stores facts from the conversation first:

```ts
const context = await plugin.getMemoryContext(messages);
const { text } = await generateText({
  model: openai("gpt-4o"),
  system: context ? `${context}\n\nYou are a helpful assistant.` : undefined,
  messages,
});
```

It returns `""` when nothing relevant was found, so it is safe to
concatenate unconditionally.

### Configuration

```ts
const { plugin } = await createVercelMemory({
  dbPath: "./my-app.db",
  plugin: {
    maxContextMemories: 5,   // memories injected / returned per search
    autoExtractFacts: true,  // extract facts from conversations automatically
    minConfidence: 0.6,      // minimum confidence for an extracted fact
    minMessageLength: 15,    // ignore very short messages when extracting
    namespace: "default",    // namespace to store/search in
  },
});
```

## LlamaIndex.TS memory block

A persistent long-term memory block for [LlamaIndex.TS](https://ts.llamaindex.ai).
It targets the memory contract in **`@llamaindex/core` 0.6** (re-exported by
`llamaindex` 0.12): chat engines and agents hold a `Memory` from
`createMemory`, and long-term recall plugs in as a `BaseMemoryBlock`.

### Installation

```bash
npm install @mem-os/sdk llamaindex
```

`@llamaindex/core` (which `llamaindex` re-exports) is an optional peer
dependency; the adapter never imports it at runtime.

### Usage

```ts
import { createMemory } from "llamaindex";
import { createLlamaIndexMemoryBlock } from "@mem-os/sdk/llamaindex";

const { memos, block } = await createLlamaIndexMemoryBlock({ dbPath: "./chat.db" });
const memory = createMemory({ memoryBlocks: [block] });

await memory.add({ role: "user", content: "What is my favourite colour?" });
const messages = await memory.getLLM(llm); // includes recalled MemOS memories
// ...pass `messages` to llm.chat(), or hand `memory` to a chat engine / agent.
await memos.close();
```

How it maps onto the `BaseMemoryBlock` contract:

| Member | Behaviour |
|--------|-----------|
| `get(messages)` | Searches MemOS for the latest user message and returns one `memory`-role message (header + one line per memory, relevance order, within `tokenBudget`); `[]` when nothing matches |
| `put(messages)` | Called by `Memory` when short-term memory overflows: stores user turns of at least `minMessageLength` characters, tagged `llamaindex`, once per message id |
| `id` / `priority` / `isLongTerm` | `"memos"` / `1` / `true` by default |
| `clear()` | MemOS extra: forgets every memory this block wrote in its namespace, leaving other memories alone |

`put` only runs when LlamaIndex flushes old turns, so short conversations
are recalled from MemOS but not written to it until they overflow the
short-term window. To persist a turn immediately, call `block.put([...])`
or `memos.store(...)` yourself.

```ts
const { block } = await createLlamaIndexMemoryBlock({
  dbPath: "./chat.db",
  block: {
    namespace: "default", // namespace written to and recalled from
    maxMemories: 5,       // memories recalled per get()
    tokenBudget: 600,     // max estimated tokens in the recalled message
    storeRoles: ["user"], // roles whose flushed turns are stored
    priority: 1,          // LlamaIndex block priority (0 = always include)
  },
});
```

## LangGraph.js store

A durable long-term memory store for [LangGraph JS](https://langchain-ai.github.io/langgraphjs/)
(`@langchain/langgraph` 1.x). `MemOSStore` implements LangGraph's
`BaseStore` contract (`get` / `put` / `search` / `delete` /
`listNamespaces`, all routed through `batch`), so anything a graph node
writes with `config.store` survives restarts and is searchable with MemOS
hybrid retrieval.

### Installation

```bash
npm install @mem-os/sdk @langchain/langgraph @langchain/core
```

`@langchain/langgraph` is an optional peer dependency: the adapter never
imports it at runtime.

### Usage

```ts
import { Annotation, START, StateGraph, type LangGraphRunnableConfig } from "@langchain/langgraph";
import { createLangGraphStore } from "@mem-os/sdk/langgraph";

const { memos, store } = await createLangGraphStore({ dbPath: "./agent.db" });
const State = Annotation.Root({ userId: Annotation<string>, recalled: Annotation<string[]> });
const graph = new StateGraph(State)
  .addNode("recall", async (s, config: LangGraphRunnableConfig) => {
    await config.store?.put(["user", s.userId, "facts"], "colour", { text: "Favourite colour is teal" });
    const hits = (await config.store?.search(["user", s.userId], { query: "favourite colour" })) ?? [];
    return { recalled: hits.map((h) => `${h.value.text} (${h.score?.toFixed(2)})`) };
  })
  .addEdge(START, "recall")
  .compile({ store });
await graph.invoke({ userId: "alice", recalled: [] });
await memos.close();
```

### Namespaces and scopes

LangGraph namespaces are label tuples and reject `:` inside a label, so
scopes are written as **leading label pairs**: `["user", "alice"]`,
`["agent", "coder"]`, `["run", "r1"]`. They map onto the MemOS scope
string (`u:alice/a:coder/r:r1`), and any remaining labels become path
segments:

| LangGraph namespace | MemOS namespace |
|---------------------|-----------------|
| `["user", "alice", "prefs"]` | `u:alice/prefs` |
| `["user", "alice", "agent", "coder"]` | `u:alice/a:coder` |
| `["docs", "faq"]` | `docs/faq` |

So items written by a graph are visible to native scope recall
(`memos.search({ scope: { user: "alice" } })`, `memos search --scope
user:alice`). Write scope pairs in user → agent → run order for that
interop; other orders still work inside the store.

### Behaviour

- **Identity.** Each `(namespace, key)` is one memory with a deterministic
  id, so `put` is an upsert, `get` is a primary-key read, and
  `put(ns, key, null)` / `delete` removes it.
- **Indexing.** The memory text is every string in the value by default;
  pass `index: ["field", "items[*].text"]` to `put` (or `fields` to the
  store) to choose fields, or `index: false` to store without making the
  item query-searchable.
- **Search.** With `query`, results keep MemOS relevance `score`s in
  descending order; ties break on most recently updated, then namespace and
  key, so ordering is stable. Without `query`, items come most recently
  updated first. `filter` matches value fields exactly or with `$eq`, `$ne`,
  `$gt`, `$gte`, `$lt`, `$lte`. Namespace prefixes match whole labels (`*`
  is a wildcard label).
- **Write screening.** Values go through the MemOS write-gate quarantine
  screen like any other memory; flagged items stay readable with `get` but
  are kept out of `search` until released. Opt out with
  `createLangGraphStore({ store: { screenWrites: false } })` for trusted data.
- **Checkpoints are not stored here.** Graph-state checkpointing is
  LangGraph's separate `BaseCheckpointSaver` contract; pair this store with
  `@langchain/langgraph-checkpoint-sqlite` (or another saver) for thread
  state.

## Building a custom adapter

See [CONTRIBUTING.md](https://github.com/Markgatcha/memos/blob/main/CONTRIBUTING.md) for the full adapter template and checklist.

The core pattern is:

1. **Before model call**: Search MemOS for relevant memories → inject into system prompt
2. **After model call**: Optionally store user input as a new memory
3. **Error handling**: If MemOS is unreachable, degrade gracefully (no memory, not an error)

```python
class MyAdapter:
    def __init__(self, memos_url="http://localhost:7400"):
        self.memos_url = memos_url

    def get_memories(self, query: str, limit: int = 5) -> list[dict]:
        """Retrieve relevant memories for injection."""
        import requests

        resp = requests.post(
            f"{self.memos_url}/api/mem/search", json={"query": query, "limit": limit}
        )
        return resp.json()

    def store_memory(self, content: str, **kwargs) -> dict:
        """Store a new memory."""
        import requests

        resp = requests.post(f"{self.memos_url}/api/mem/store", json={"content": content, **kwargs})
        return resp.json()
```
