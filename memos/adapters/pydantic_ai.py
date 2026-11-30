"""
MemOS Pydantic AI Adapter — persistent memory for Pydantic AI agents.

Gives a Pydantic AI agent three memory tools (``search_memories``,
``store_memory``, ``forget_memory``) and, on every run, injects a
token-bounded block of memories relevant to the user's prompt into the
agent's instructions. Everything is packaged as one Pydantic AI
``FunctionToolset``, so wiring it in is one argument.

The adapter talks to a running MemOS HTTP server (``memos-server``) over
the standard library; constructing it makes no network call.

Installation:
    pip install "mem-os-python[pydantic-ai]"

Usage:
    from pydantic_ai import Agent
    from memos.adapters.pydantic_ai import MemOSPydanticMemory

    memory = MemOSPydanticMemory(token_budget=400)
    agent = Agent("openai:gpt-4o", toolsets=[memory.toolset])

    agent.run_sync("Remember that I prefer dark mode.")
    result = agent.run_sync("Which theme do I like?")
    print(result.output)  # → recalls "dark mode" from MemOS

Set ``MEMOS_URL`` (default ``http://localhost:7400``) and, if the server
was started with ``MEMOS_API_KEY``, the same variable here.
"""

from __future__ import annotations

import asyncio
from typing import Any

try:
    from pydantic_ai import RunContext
    from pydantic_ai.toolsets import FunctionToolset
except ImportError as exc:  # pragma: no cover - exercised only without the extra
    raise ImportError(
        'memos.adapters.pydantic_ai requires Pydantic AI: pip install "mem-os-python[pydantic-ai]"'
    ) from exc

from memos.adapters._http import MemOSClient, estimate_tokens, node_of

MEMORY_TYPES = ("fact", "preference", "context", "relationship", "entity", "custom")

_HEADER = "Relevant memories from previous sessions (cite as [mem:<id>]):"


class MemOSPydanticMemory:
    """
    Persistent MemOS memory for a Pydantic AI agent.

    Pass :attr:`toolset` to ``Agent(toolsets=[...])``. It carries the memory
    tools and a dynamic instruction that recalls memories for the current
    prompt, bounded by ``token_budget``.
    """

    def __init__(
        self,
        memos_url: str | None = None,
        *,
        api_key: str | None = None,
        token_budget: int = 600,
        max_memories: int = 8,
        min_score: float = 0.0,
        inject_context: bool = True,
        source: str = "pydantic_ai",
        timeout: float = 30.0,
    ) -> None:
        """
        Args:
            memos_url: MemOS server URL (default ``$MEMOS_URL`` or
                ``http://localhost:7400``).
            api_key: Bearer token (default ``$MEMOS_API_KEY``).
            token_budget: Upper bound, in estimated tokens, on the injected
                memory block (header included).
            max_memories: Most memories considered for the block and the
                default ``search_memories`` limit.
            min_score: Drop recalled memories scoring below this.
            inject_context: Set ``False`` to expose only the tools.
            source: ``metadata.source`` stamped on stored memories.
            timeout: Per-request timeout in seconds.
        """
        if token_budget < 1:
            raise ValueError("token_budget must be positive")
        self.client = MemOSClient(memos_url, api_key=api_key, timeout=timeout)
        self.token_budget = token_budget
        self.max_memories = max_memories
        self.min_score = min_score
        self.inject_context = inject_context
        self.source = source
        self._toolset: FunctionToolset[Any] | None = None

    # ------------------------------------------------------------------
    # Pydantic AI integration
    # ------------------------------------------------------------------

    @property
    def toolset(self) -> FunctionToolset[Any]:
        """A ``FunctionToolset`` with the memory tools and context injection."""
        if self._toolset is None:
            self._toolset = FunctionToolset(
                [self.search_memories, self.store_memory, self.forget_memory],
                instructions=self.instructions if self.inject_context else None,
            )
        return self._toolset

    async def instructions(self, ctx: RunContext[Any]) -> str | None:
        """Dynamic instruction: the memory block for this run's prompt.

        Runs the HTTP call in a worker thread so the event loop never
        blocks. A memory outage degrades to no block, never a failed run.
        """
        prompt = ctx.prompt if isinstance(ctx.prompt, str) else None
        if not prompt or not prompt.strip():
            return None
        try:
            block = await asyncio.to_thread(self.context_block, prompt)
        except (ConnectionError, RuntimeError, ValueError):
            return None
        return block or None

    # ------------------------------------------------------------------
    # Tools (plain methods, so they are usable without an agent too)
    # ------------------------------------------------------------------

    def search_memories(self, query: str, limit: int | None = None) -> list[dict[str, Any]]:
        """Search the user's persistent memory for facts, preferences and context.

        Call this before answering personal or preference questions, or when
        earlier conversations may matter.

        Args:
            query: Natural-language search query.
            limit: Maximum number of memories to return (1-50).
        """
        size = max(1, min(int(limit or self.max_memories), 50))
        hits = self.client.search(query, limit=size)
        return [_entry(hit) for hit in hits if float(hit.get("score", 0.0)) >= self.min_score]

    def store_memory(
        self,
        content: str,
        type: str = "fact",
        tags: list[str] | None = None,
    ) -> dict[str, Any]:
        """Persist a durable fact or preference the user would want remembered later.

        Args:
            content: The memory, as one self-contained sentence.
            type: One of fact, preference, context, relationship, entity, custom.
            tags: Optional labels for later filtering.
        """
        memory_type = type if type in MEMORY_TYPES else "fact"
        node = self.client.store(
            content,
            type=memory_type,
            tags=list(tags or []),
            metadata={"source": self.source},
        )
        return {"id": node.get("id"), "stored": bool(node.get("id"))}

    def forget_memory(self, memory_id: str) -> dict[str, Any]:
        """Delete a memory that is wrong or that the user asked to forget.

        Args:
            memory_id: The id shown as [mem:<id>] or returned by search_memories.
        """
        return {"id": memory_id, "forgotten": self.client.forget(memory_id)}

    # ------------------------------------------------------------------
    # Context block
    # ------------------------------------------------------------------

    def context_block(self, query: str) -> str:
        """Memories relevant to ``query``, formatted for the prompt.

        Lines are added in relevance order while the whole block stays
        within ``token_budget``; returns ``""`` when nothing fits or matches.
        """
        hits = self.client.search(query, limit=self.max_memories)
        lines = [_HEADER]
        used = estimate_tokens(_HEADER)
        for hit in hits:
            score = float(hit.get("score", 0.0))
            if score < self.min_score:
                continue
            node = node_of(hit)
            content = str(node.get("content", "")).strip()
            if not content:
                continue
            line = f"- [{node.get('type', 'fact')}] {content} [mem:{node.get('id', '?')}]"
            cost = estimate_tokens(line)
            if used + cost > self.token_budget:
                continue
            lines.append(line)
            used += cost
        return "\n".join(lines) if len(lines) > 1 else ""


def _entry(hit: dict[str, Any]) -> dict[str, Any]:
    node = node_of(hit)
    return {
        "id": node.get("id"),
        "content": node.get("content", ""),
        "type": node.get("type", "fact"),
        "tags": node.get("tags", []),
        "score": round(float(hit.get("score", 0.0)), 4),
    }
