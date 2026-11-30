"""Shared fixtures for the Python adapter tests.

``fake_memos`` runs a small in-process HTTP server that speaks the subset of
the MemOS REST API the adapters use, with the same response shapes as
``memos/server`` (``store`` → ``{"node", "links"}``, ``search`` →
``[{"node", "score"}]``, 404 for unknown ids). Adapters exercise their real
``urllib`` transport against it, so no Node subprocess is needed.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

_WORD = re.compile(r"[a-z0-9]+")


def _words(text: str) -> set[str]:
    return {w for w in _WORD.findall(text.lower()) if len(w) > 2}


@dataclass
class FakeMemos:
    """State of the fake server, inspectable from tests."""

    url: str = ""
    memories: dict[str, dict[str, Any]] = field(default_factory=dict)
    requests: list[tuple[str, str, dict[str, Any] | None, dict[str, str]]] = field(
        default_factory=list
    )
    api_key: str = ""

    def add(self, content: str, **kwargs: Any) -> dict[str, Any]:
        node = {
            "id": str(uuid.uuid4()),
            "content": content,
            "summary": content[:80],
            "type": kwargs.get("type", "fact"),
            "metadata": kwargs.get("metadata", {}),
            "tags": kwargs.get("tags", []),
            "importance": kwargs.get("importance", 0.5),
            "namespace": "default",
            "createdAt": 1_700_000_000_000 + len(self.memories),
            "updatedAt": 1_700_000_000_000 + len(self.memories),
        }
        self.memories[node["id"]] = node
        return node

    def search(self, query: str, limit: int) -> list[dict[str, Any]]:
        terms = _words(query)
        scored = []
        for node in self.memories.values():
            overlap = len(terms & _words(node["content"]))
            if overlap:
                scored.append({"node": node, "score": round(overlap / len(terms), 4)})
        scored.sort(key=lambda hit: (-hit["score"], hit["node"]["createdAt"]))
        return scored[:limit]


def _make_handler(state: FakeMemos) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args: Any) -> None:  # keep pytest output clean
            pass

        def _reply(self, status: int, payload: Any) -> None:
            body = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _record(self, data: dict[str, Any] | None) -> bool:
            state.requests.append((self.command, self.path, data, dict(self.headers)))
            authorized = self.headers.get("Authorization") == f"Bearer {state.api_key}"
            if state.api_key and self.path != "/health" and not authorized:
                self._reply(401, {"detail": "Unauthorized"})
                return False
            return True

        def do_GET(self) -> None:  # noqa: N802 - http.server API
            if not self._record(None):
                return
            if self.path == "/health":
                self._reply(200, {"status": "ok", "service": "memos", "version": "test"})
            elif self.path == "/api/mem/count":
                self._reply(200, {"count": len(state.memories)})
            else:
                self._reply(404, {"detail": "Not Found"})

        def do_POST(self) -> None:  # noqa: N802 - http.server API
            length = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(length) or b"{}")
            if not self._record(data):
                return
            path = self.path
            if path == "/api/mem/store":
                if not str(data.get("content", "")).strip():
                    self._reply(422, {"detail": "content must not be empty"})
                    return
                content = data.pop("content")
                self._reply(200, {"node": state.add(content, **data), "links": []})
            elif path == "/api/mem/search":
                self._reply(200, state.search(data.get("query") or "", int(data.get("limit", 20))))
            elif path == "/api/mem/retrieve":
                node = state.memories.get(data.get("id", ""))
                if node is None:
                    self._reply(404, {"detail": f"Memory not found: {data.get('id')}"})
                else:
                    self._reply(200, node)
            elif path == "/api/mem/forget":
                if state.memories.pop(data.get("id", ""), None) is None:
                    self._reply(404, {"detail": f"Memory not found: {data.get('id')}"})
                else:
                    self._reply(200, {"deleted": True, "id": data["id"]})
            elif path == "/api/mem/context-pack":
                hits = state.search(data.get("query", ""), 20)
                items = [
                    {
                        "id": h["node"]["id"],
                        "content": h["node"]["content"],
                        "summary": h["node"]["summary"],
                        "score": h["score"],
                        "trust": "user",
                        "source": "user_input",
                        "tags": h["node"]["tags"],
                        "updatedAt": "2026-11-30T00:00:00.000Z",
                    }
                    for h in hits
                ]
                self._reply(
                    200,
                    {
                        "schema": "ai-trio.memos.context-pack.v1",
                        "query": data.get("query", ""),
                        "namespace": "default",
                        "tokenBudget": data.get("token_budget", 1200),
                        "items": items,
                    },
                )
            else:
                self._reply(404, {"detail": "Not Found"})

    return Handler


@pytest.fixture
def fake_memos() -> Iterator[FakeMemos]:
    """A running fake MemOS server; ``fake_memos.url`` is its base URL."""
    state = FakeMemos()
    server = ThreadingHTTPServer(("127.0.0.1", 0), _make_handler(state))
    state.url = f"http://127.0.0.1:{server.server_address[1]}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield state
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def dead_memos_url() -> str:
    """A loopback URL with nothing listening on it."""
    import socket

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    return f"http://127.0.0.1:{port}"
