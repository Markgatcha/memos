"""Tests for the Open WebUI tool (integrations/openwebui/memos_tool.py).

The tool is a standalone file pasted into Open WebUI, so it is loaded by
path rather than imported from a package.
"""

from __future__ import annotations

import ast
import asyncio
import importlib.util
import sys
from pathlib import Path
from typing import Any

import pytest

TOOL_PATH = Path(__file__).resolve().parents[1] / "integrations" / "openwebui" / "memos_tool.py"


def load_tool(url: str, api_key: str = "") -> Any:
    spec = importlib.util.spec_from_file_location("memos_openwebui_tool", TOOL_PATH)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    tools = module.Tools()
    tools.valves = tools.Valves(MEMOS_URL=url, MEMOS_API_KEY=api_key, TIMEOUT_SECONDS=2)
    return tools


def test_only_stdlib_and_pydantic_imports() -> None:
    allowed = set(sys.stdlib_module_names) | {"pydantic", "__future__"}
    tree = ast.parse(TOOL_PATH.read_text(encoding="utf-8"))
    imported = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported |= {alias.name.split(".")[0] for alias in node.names}
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported.add(node.module.split(".")[0])
    assert imported <= allowed, imported - allowed


def test_frontmatter_and_valve_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    text = TOOL_PATH.read_text(encoding="utf-8")
    assert text.startswith('"""\ntitle: MemOS Memory\n')
    monkeypatch.delenv("MEMOS_URL", raising=False)
    tools = load_tool("http://x")
    assert tools.Valves().MEMOS_URL == "http://localhost:7400"
    monkeypatch.setenv("MEMOS_URL", "http://memos.lan:7400")
    assert tools.Valves().MEMOS_URL == "http://memos.lan:7400"


def test_search_returns_citations_with_id_and_score(fake_memos) -> None:
    kept = fake_memos.add("The user prefers dark mode in every editor", type="preference")
    tools = load_tool(fake_memos.url)
    events: list[dict[str, Any]] = []

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    out = asyncio.run(tools.search_memories("Which editor mode does the user prefer?", 3, emit))

    assert f"[mem:{kept['id']}]" in out
    assert "score: " in out and "dark mode" in out
    assert events[0]["type"] == "citation"
    meta = events[0]["data"]["metadata"][0]
    assert meta["memory_id"] == kept["id"] and isinstance(meta["score"], float)
    assert tools.citation is False  # the tool's own citations replace the default one


def test_search_without_matches(fake_memos) -> None:
    tools = load_tool(fake_memos.url)
    assert (
        asyncio.run(tools.search_memories("zebra quantum"))
        == 'No memories found for "zebra quantum".'
    )


def test_store_then_search(fake_memos) -> None:
    tools = load_tool(fake_memos.url)
    out = asyncio.run(
        tools.store_memory("Alice is allergic to peanuts", "preference", __user__={"id": "u-1"})
    )
    assert out.startswith("Stored memory [mem:")
    stored = next(iter(fake_memos.memories.values()))
    assert stored["type"] == "preference"
    assert stored["metadata"] == {"source": "openwebui", "openwebui_user_id": "u-1"}
    assert "allergic to peanuts" in asyncio.run(tools.search_memories("peanuts allergy"))
    assert asyncio.run(tools.store_memory("   ")) == "Nothing stored: the memory content was empty."


def test_memory_health(fake_memos) -> None:
    fake_memos.add("one")
    tools = load_tool(fake_memos.url)
    assert asyncio.run(tools.memory_health()) == (
        f"MemOS test at {fake_memos.url}: status ok, 1 memories stored."
    )


def test_server_not_running_is_a_readable_message(dead_memos_url) -> None:
    tools = load_tool(dead_memos_url)
    for coro in (
        tools.search_memories("anything"),
        tools.store_memory("something worth keeping"),
        tools.memory_health(),
    ):
        message = asyncio.run(coro)
        assert message.startswith(f"MemOS is not reachable at {dead_memos_url}")
        assert "memos-server" in message


def test_api_key_and_unauthorized_message(fake_memos) -> None:
    fake_memos.api_key = "s3cret"
    assert "401 Unauthorized" in asyncio.run(load_tool(fake_memos.url).memory_health())
    tools = load_tool(fake_memos.url, api_key="s3cret")
    assert "status ok" in asyncio.run(tools.memory_health())
    assert fake_memos.requests[-1][3]["Authorization"] == "Bearer s3cret"


def test_link_local_url_is_refused() -> None:
    tools = load_tool("http://169.254.169.254")
    assert "SSRF guard" in asyncio.run(tools.memory_health())
