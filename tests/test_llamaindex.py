"""Tests for the LlamaIndex adapter (``memos.adapters.llamaindex``).

Skipped when ``llama-index-core`` is not installed. Uses LlamaIndex's
``MockLLM`` (which echoes its prompt) and the ``fake_memos`` HTTP server.
"""

from __future__ import annotations

import asyncio
import importlib

import pytest

pytest.importorskip("llama_index.core")

from llama_index.core.base.llms.types import ChatMessage, MessageRole  # noqa: E402
from llama_index.core.chat_engine import SimpleChatEngine  # noqa: E402
from llama_index.core.llms.mock import MockLLM  # noqa: E402
from llama_index.core.memory import Memory  # noqa: E402

from memos.adapters._http import estimate_tokens  # noqa: E402
from memos.adapters.llamaindex import MemOSMemory, MemOSMemoryBlock  # noqa: E402


def user(text: str) -> ChatMessage:
    return ChatMessage(role=MessageRole.USER, content=text)


def assistant(text: str) -> ChatMessage:
    return ChatMessage(role=MessageRole.ASSISTANT, content=text)


# ---------------------------------------------------------------------------
# MemOSMemory (BaseMemory)
# ---------------------------------------------------------------------------


def test_put_stores_long_user_messages_only(fake_memos) -> None:
    memory = MemOSMemory(memos_url=fake_memos.url, session_id="s1")
    memory.put(user("I prefer dark mode in every editor"))
    memory.put(user("ok thanks"))  # shorter than min_message_length
    memory.put(assistant("Noted, dark mode it is."))

    stored = list(fake_memos.memories.values())
    assert [m["content"] for m in stored] == ["I prefer dark mode in every editor"]
    assert stored[0]["metadata"] == {"source": "llamaindex", "session_id": "s1"}
    assert len(memory.get_all()) == 3


def test_get_prepends_relevant_memories(fake_memos) -> None:
    fake_memos.add("The user prefers dark mode in every editor", type="preference")
    fake_memos.add("Bob lives in Oslo")
    memory = MemOSMemory(memos_url=fake_memos.url)
    memory.put(assistant("Hello!"))

    messages = memory.get("Which editor mode does the user prefer?")

    assert messages[0].role == MessageRole.SYSTEM
    assert "[preference] The user prefers dark mode" in messages[0].content
    assert "Oslo" not in messages[0].content
    assert messages[1:] == memory.get_all()


def test_get_without_input_uses_latest_user_message(fake_memos) -> None:
    fake_memos.add("Alice is allergic to peanuts")
    memory = MemOSMemory(memos_url=fake_memos.url, auto_store=False)
    memory.set([user("Does Alice have any allergies to peanuts?")])
    assert "allergic to peanuts" in memory.get()[0].content


def test_get_without_matches_returns_buffer_only(fake_memos) -> None:
    memory = MemOSMemory(memos_url=fake_memos.url, auto_store=False)
    memory.put(user("zebra quantum lasagne"))
    assert memory.get() == memory.get_all()


def test_reset_clears_buffer_but_keeps_long_term_memory(fake_memos) -> None:
    memory = MemOSMemory(memos_url=fake_memos.url)
    memory.put(user("My favourite colour is teal, remember it"))
    memory.reset()
    assert memory.get_all() == []

    # A brand-new memory object (e.g. a new process) still recalls it.
    fresh = MemOSMemory(memos_url=fake_memos.url)
    assert "teal" in fresh.get("favourite colour")[0].content


def test_token_budget_bounds_the_memory_message(fake_memos) -> None:
    for i in range(20):
        fake_memos.add(f"Falcon rollout note {i}: " + "details about the falcon rollout " * 6)
    memory = MemOSMemory(memos_url=fake_memos.url, max_context_memories=20, token_budget=100)
    block = memory.get("falcon rollout details")[0].content
    assert estimate_tokens(block) <= 100
    assert 1 <= block.count("\n- ") < 20


def test_from_defaults_and_remember_recall_forget(fake_memos) -> None:
    memory = MemOSMemory.from_defaults(memos_url=fake_memos.url, chat_history=[assistant("hi")])
    assert len(memory.get_all()) == 1
    node = memory.remember("Carol plays the cello", type="preference")
    hits = memory.recall("cello")
    assert hits[0]["node"]["id"] == node["id"]
    assert memory.forget(node["id"]) is True
    assert memory.forget(node["id"]) is False


def test_async_api_delegates_to_sync(fake_memos) -> None:
    fake_memos.add("Dana runs marathons every spring")
    memory = MemOSMemory(memos_url=fake_memos.url)

    async def run() -> list[ChatMessage]:
        await memory.aput(user("Tell me about marathons and Dana"))
        return await memory.aget()

    messages = asyncio.run(run())
    assert "marathons" in messages[0].content


def test_chat_engine_round_trip(fake_memos) -> None:
    first = SimpleChatEngine.from_defaults(
        llm=MockLLM(), memory=MemOSMemory(memos_url=fake_memos.url)
    )
    first.chat("I always take my coffee with oat milk")

    # New engine + memory: the fact comes back from MemOS, not the buffer.
    second = SimpleChatEngine.from_defaults(
        llm=MockLLM(), memory=MemOSMemory(memos_url=fake_memos.url)
    )
    reply = str(second.chat("How do I take my coffee?"))
    assert "oat milk" in reply
    assert reply.index("Relevant memories") < reply.index("How do I take my coffee?")


def test_unreachable_server_raises_readable_error(dead_memos_url) -> None:
    memory = MemOSMemory(memos_url=dead_memos_url, timeout=2)
    with pytest.raises(ConnectionError, match="Cannot reach MemOS"):
        memory.get("anything")


def test_rejects_link_local_urls() -> None:
    memory = MemOSMemory(memos_url="http://169.254.169.254")
    with pytest.raises(ValueError, match="SSRF"):
        memory.get("anything")


def test_exported_from_adapters_package() -> None:
    adapters = importlib.import_module("memos.adapters")
    assert adapters.MemOSLlamaIndexMemory is MemOSMemory
    assert adapters.MemOSMemoryBlock is MemOSMemoryBlock


# ---------------------------------------------------------------------------
# MemOSMemoryBlock (for llama_index.core.memory.Memory)
# ---------------------------------------------------------------------------


def test_memory_block_put_and_get(fake_memos) -> None:
    block = MemOSMemoryBlock(memos_url=fake_memos.url)

    async def run() -> str:
        await block.aput(
            [user("I am training for the Bergen marathon"), assistant("Great!")],
            session_id="s9",
        )
        return await block.aget([user("Which marathon am I training for?")])

    text = asyncio.run(run())
    assert "Bergen marathon" in text
    stored = list(fake_memos.memories.values())
    assert len(stored) == 1
    assert stored[0]["metadata"] == {"source": "llamaindex", "session_id": "s9"}


def test_memory_block_inside_llamaindex_memory(fake_memos) -> None:
    fake_memos.add("Erin's cat is called Miso")
    memory = Memory.from_defaults(
        session_id="erin",
        memory_blocks=[MemOSMemoryBlock(memos_url=fake_memos.url)],
    )
    memory.put(user("What is the name of Erin's cat?"))
    messages = memory.get()
    rendered = "\n".join(m.content or "" for m in messages)
    assert "<memos>" in rendered
    assert "Miso" in rendered
