"""
MemOS LlamaIndex Adapter — persistent memory for LlamaIndex chat engines
and agents (``llama-index-core`` 0.14).

Two integration points, both backed by the MemOS HTTP API:

- :class:`MemOSMemory` — a ``BaseMemory`` implementation. Keeps the current
  conversation in a short-term buffer, stores user messages in MemOS, and
  prepends memories relevant to the latest input as a system message. Pass
  it anywhere LlamaIndex accepts ``memory=``.
- :class:`MemOSMemoryBlock` — a ``BaseMemoryBlock`` for LlamaIndex's
  ``Memory`` class: messages flushed out of short-term memory are stored in
  MemOS, and relevant memories are rendered into the ``<memory>`` block.

Installation:
    pip install "mem-os-python[llamaindex]"

Usage:
    from llama_index.core.chat_engine import SimpleChatEngine
    from llama_index.llms.openai import OpenAI
    from memos.adapters.llamaindex import MemOSMemory

    memory = MemOSMemory()
    chat = SimpleChatEngine.from_defaults(llm=OpenAI(model="gpt-4o"), memory=memory)

    chat.chat("I prefer dark mode")
    chat.chat("What theme do I like?")
    # → the engine recalls "dark mode" from MemOS, even in a new process

Set ``MEMOS_URL`` (default ``http://localhost:7400``) and, when the server
requires one, ``MEMOS_API_KEY``. Nothing touches the network at import or
construction time.
"""

from __future__ import annotations

import asyncio
from typing import Any

try:
    from llama_index.core.base.llms.types import ChatMessage, MessageRole
    from llama_index.core.memory import BaseMemoryBlock
    from llama_index.core.memory.types import BaseMemory
except ImportError as exc:  # pragma: no cover - exercised only without the extra
    raise ImportError(
        'memos.adapters.llamaindex requires LlamaIndex: pip install "mem-os-python[llamaindex]"'
    ) from exc

from pydantic import Field, PrivateAttr

from memos.adapters._http import MemOSClient, estimate_tokens, node_of

_HEADER = "Relevant memories from previous sessions:"


def _message_text(message: ChatMessage) -> str:
    return (message.content or "").strip()


def _last_user_text(messages: list[ChatMessage] | None) -> str:
    for message in reversed(messages or []):
        if message.role == MessageRole.USER and _message_text(message):
            return _message_text(message)
    return ""


def _render(hits: list[dict[str, Any]], token_budget: int | None) -> str:
    """Format search hits as a bulleted block, optionally token-bounded."""
    lines = [_HEADER]
    used = estimate_tokens(_HEADER)
    for hit in hits:
        node = node_of(hit)
        content = str(node.get("content", "")).strip()
        if not content:
            continue
        line = f"- [{node.get('type', 'fact')}] {content}"
        cost = estimate_tokens(line)
        if token_budget is not None and used + cost > token_budget:
            continue
        lines.append(line)
        used += cost
    return "\n".join(lines) if len(lines) > 1 else ""


class MemOSMemory(BaseMemory):
    """
    LlamaIndex ``BaseMemory`` backed by MemOS.

    The chat buffer lives in this object; durable memories live in MemOS
    and survive restarts. ``reset()`` clears only the buffer.
    """

    memos_url: str | None = Field(
        default=None, description="MemOS server URL (default $MEMOS_URL or localhost:7400)."
    )
    api_key: str | None = Field(default=None, description="Bearer token (default $MEMOS_API_KEY).")
    max_context_memories: int = Field(default=5, description="Memories recalled per get().")
    token_budget: int | None = Field(
        default=None, description="Max estimated tokens in the injected memory message."
    )
    auto_store: bool = Field(default=True, description="Store user messages put() into memory.")
    min_message_length: int = Field(default=15, description="Shortest user message to store.")
    source: str = Field(default="llamaindex", description="metadata.source on stored memories.")
    session_id: str = Field(default="", description="Stamped into metadata.session_id.")
    timeout: float = Field(default=30.0, description="Per-request timeout in seconds.")

    _client: MemOSClient = PrivateAttr()
    _buffer: list[ChatMessage] = PrivateAttr(default_factory=list)

    def model_post_init(self, __context: Any) -> None:
        self._client = MemOSClient(self.memos_url, api_key=self.api_key, timeout=self.timeout)
        self._buffer = []

    @classmethod
    def class_name(cls) -> str:
        return "MemOSMemory"

    @classmethod
    def from_defaults(cls, **kwargs: Any) -> MemOSMemory:
        """Create a memory; keyword arguments are the class fields."""
        chat_history = kwargs.pop("chat_history", None)
        memory = cls(**kwargs)
        if chat_history:
            memory.set(list(chat_history))
        return memory

    # -- BaseMemory contract --------------------------------------------

    def get(self, input: str | None = None, **kwargs: Any) -> list[ChatMessage]:
        """Chat history, led by a system message of relevant MemOS memories.

        The search query is ``input`` or, when absent, the latest user
        message in the buffer. Without either, only the buffer is returned.
        """
        query = (input or "").strip() or _last_user_text(self._buffer)
        history = list(self._buffer)
        if not query:
            return history
        block = _render(
            self._client.search(query, limit=self.max_context_memories), self.token_budget
        )
        if not block:
            return history
        return [ChatMessage(role=MessageRole.SYSTEM, content=block), *history]

    def get_all(self) -> list[ChatMessage]:
        """The full short-term buffer, without recalled memories."""
        return list(self._buffer)

    def put(self, message: ChatMessage) -> None:
        """Append to the buffer; long-enough user messages are also stored."""
        self._buffer.append(message)
        text = _message_text(message)
        if (
            self.auto_store
            and message.role == MessageRole.USER
            and len(text) >= self.min_message_length
        ):
            self.remember(text)

    def set(self, messages: list[ChatMessage]) -> None:
        """Replace the buffer. Does not write to MemOS."""
        self._buffer = list(messages)

    def reset(self) -> None:
        """Clear the buffer. Memories already stored in MemOS are kept."""
        self._buffer = []

    # -- Helpers ----------------------------------------------------------

    def remember(self, content: str, **kwargs: Any) -> dict[str, Any]:
        """Store a memory directly; returns the created node."""
        metadata = {"source": self.source, **kwargs.pop("metadata", {})}
        if self.session_id:
            metadata.setdefault("session_id", self.session_id)
        return self._client.store(
            content, type=kwargs.pop("type", "fact"), metadata=metadata, **kwargs
        )

    def recall(self, query: str, limit: int = 5) -> list[dict[str, Any]]:
        """Search MemOS; returns ``[{"node": {...}, "score": float}, ...]``."""
        return self._client.search(query, limit=limit)

    def forget(self, memory_id: str) -> bool:
        """Delete one memory from MemOS. ``False`` when it did not exist."""
        return self._client.forget(memory_id)


class MemOSMemoryBlock(BaseMemoryBlock[str]):
    """
    Long-term memory block for LlamaIndex's ``Memory`` class.

    ``Memory`` flushes old chat turns into its blocks; this block stores the
    user turns in MemOS and, on read, renders memories relevant to the
    latest user message::

        from llama_index.core.memory import Memory
        memory = Memory.from_defaults(
            session_id="alice",
            memory_blocks=[MemOSMemoryBlock()],
        )
    """

    name: str = Field(default="memos", description="Block name in the <memory> template.")
    description: str | None = Field(default="Long-term memories recalled from MemOS.")
    memos_url: str | None = Field(default=None, description="MemOS server URL.")
    api_key: str | None = Field(default=None, description="Bearer token.")
    max_memories: int = Field(default=5, description="Memories recalled per read.")
    token_budget: int | None = Field(default=None, description="Max estimated tokens per read.")
    min_message_length: int = Field(default=15, description="Shortest user message to store.")
    source: str = Field(default="llamaindex", description="metadata.source on stored memories.")
    timeout: float = Field(default=30.0, description="Per-request timeout in seconds.")

    _client: MemOSClient = PrivateAttr()

    def model_post_init(self, __context: Any) -> None:
        self._client = MemOSClient(self.memos_url, api_key=self.api_key, timeout=self.timeout)

    async def _aget(self, messages: list[ChatMessage] | None = None, **block_kwargs: Any) -> str:
        query = _last_user_text(messages)
        if not query:
            return ""
        hits = await asyncio.to_thread(self._client.search, query, self.max_memories)
        return _render(hits, self.token_budget)

    async def _aput(self, messages: list[ChatMessage]) -> None:
        for message in messages:
            text = _message_text(message)
            if message.role != MessageRole.USER or len(text) < self.min_message_length:
                continue
            metadata: dict[str, Any] = {"source": self.source}
            session_id = message.additional_kwargs.get("session_id")
            if session_id:
                metadata["session_id"] = session_id
            await asyncio.to_thread(self._client.store, text, type="fact", metadata=metadata)
