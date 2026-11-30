"""Tests for the Pydantic AI adapter (``memos.adapters.pydantic_ai``).

Skipped when ``pydantic-ai`` is not installed. Agents run against Pydantic
AI's ``FunctionModel`` / ``TestModel`` and the ``fake_memos`` HTTP server, so
no model API key or Node process is needed.
"""

from __future__ import annotations

import importlib
import subprocess
import sys

import pytest

pytest.importorskip("pydantic_ai")

from pydantic_ai import Agent  # noqa: E402
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart  # noqa: E402
from pydantic_ai.models.function import AgentInfo, FunctionModel  # noqa: E402
from pydantic_ai.models.test import TestModel  # noqa: E402

from memos.adapters._http import estimate_tokens  # noqa: E402
from memos.adapters.pydantic_ai import MemOSPydanticMemory  # noqa: E402


@pytest.fixture(autouse=True)
def _quiet_banner(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PYDANTIC_AI_NO_BANNER", "1")


def _capture_instructions() -> tuple[FunctionModel, dict[str, object]]:
    seen: dict[str, object] = {}

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen["instructions"] = info.instructions
        seen["tools"] = sorted(tool.name for tool in info.function_tools)
        return ModelResponse(parts=[TextPart("ok")])

    return FunctionModel(respond), seen


def test_import_makes_no_network_call() -> None:
    # A fresh interpreter with every socket connect forbidden must still be
    # able to import the adapter and construct it.
    code = (
        "import socket\n"
        "def deny(*a, **k): raise AssertionError('network call during import')\n"
        "socket.socket.connect = deny\n"
        "socket.create_connection = deny\n"
        "socket.getaddrinfo = deny\n"
        "from memos.adapters.pydantic_ai import MemOSPydanticMemory\n"
        "MemOSPydanticMemory('http://example.invalid:1').toolset\n"
    )
    subprocess.run([sys.executable, "-c", code], check=True)


def test_toolset_exposes_search_store_forget(fake_memos) -> None:
    memory = MemOSPydanticMemory(fake_memos.url)
    model, seen = _capture_instructions()
    Agent(model, toolsets=[memory.toolset]).run_sync("hello there")
    assert seen["tools"] == ["forget_memory", "search_memories", "store_memory"]


def test_relevant_memories_are_injected_into_instructions(fake_memos) -> None:
    kept = fake_memos.add("The user prefers dark mode in every editor", type="preference")
    fake_memos.add("Bob lives in Oslo")
    memory = MemOSPydanticMemory(fake_memos.url)
    model, seen = _capture_instructions()

    Agent(model, toolsets=[memory.toolset]).run_sync("Which editor mode does the user prefer?")

    instructions = str(seen["instructions"])
    assert "dark mode" in instructions
    assert f"[mem:{kept['id']}]" in instructions
    assert "Oslo" not in instructions


def test_context_block_respects_token_budget(fake_memos) -> None:
    for i in range(30):
        fake_memos.add(f"Project falcon note {i}: " + "details about the falcon rollout " * 6)
    memory = MemOSPydanticMemory(fake_memos.url, token_budget=120, max_memories=30)

    block = memory.context_block("falcon rollout details")

    assert block.startswith("Relevant memories")
    assert estimate_tokens(block) <= 120
    assert 1 <= block.count("[mem:") < 30


def test_no_block_when_nothing_matches(fake_memos) -> None:
    memory = MemOSPydanticMemory(fake_memos.url)
    model, seen = _capture_instructions()
    Agent(model, toolsets=[memory.toolset]).run_sync("zebra quantum lasagne")
    assert not seen["instructions"]


def test_server_outage_degrades_to_tools_only(dead_memos_url) -> None:
    memory = MemOSPydanticMemory(dead_memos_url, timeout=2)
    model, seen = _capture_instructions()
    result = Agent(model, toolsets=[memory.toolset]).run_sync("What do I like?")
    assert result.output == "ok"
    assert not seen["instructions"]


def test_tools_round_trip_through_an_agent(fake_memos) -> None:
    memory = MemOSPydanticMemory(fake_memos.url)
    # TestModel calls every tool once with generated arguments.
    result = Agent(TestModel(), toolsets=[memory.toolset]).run_sync("go")
    assert "search_memories" in result.output
    stores = [r for r in fake_memos.requests if r[1] == "/api/mem/store"]
    assert stores and stores[0][2]["metadata"] == {"source": "pydantic_ai"}


def test_store_search_forget_directly(fake_memos) -> None:
    memory = MemOSPydanticMemory(fake_memos.url)

    stored = memory.store_memory("Alice is allergic to peanuts", type="preference", tags=["health"])
    assert stored["stored"] is True

    hits = memory.search_memories("peanuts allergy")
    assert hits[0]["id"] == stored["id"]
    assert hits[0]["type"] == "preference"
    assert isinstance(hits[0]["score"], float)

    assert memory.forget_memory(stored["id"]) == {"id": stored["id"], "forgotten": True}
    assert memory.forget_memory(stored["id"])["forgotten"] is False
    assert memory.search_memories("peanuts allergy") == []


def test_unknown_memory_type_falls_back_to_fact(fake_memos) -> None:
    memory = MemOSPydanticMemory(fake_memos.url)
    memory.store_memory("Bob owns a sailboat", type="not-a-type")
    assert next(iter(fake_memos.memories.values()))["type"] == "fact"


def test_api_key_is_sent_as_bearer_token(fake_memos, monkeypatch: pytest.MonkeyPatch) -> None:
    fake_memos.api_key = "s3cret"
    monkeypatch.setenv("MEMOS_API_KEY", "s3cret")
    memory = MemOSPydanticMemory(fake_memos.url)
    assert memory.store_memory("Carol plays the cello")["stored"] is True
    assert fake_memos.requests[-1][3]["Authorization"] == "Bearer s3cret"


def test_rejects_link_local_urls() -> None:
    memory = MemOSPydanticMemory("http://169.254.169.254")
    with pytest.raises(ValueError, match="SSRF"):
        memory.search_memories("anything")


def test_exported_from_adapters_package() -> None:
    adapters = importlib.import_module("memos.adapters")
    assert adapters.MemOSPydanticMemory is MemOSPydanticMemory
