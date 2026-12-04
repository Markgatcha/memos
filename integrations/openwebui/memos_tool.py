"""
title: MemOS Memory
author: Markgatcha
author_url: https://github.com/Markgatcha/memos
funding_url: https://ko-fi.com/hitvdrs
version: 0.1.0
license: MIT
description: Local-first persistent memory for Open WebUI. Search, store, and health-check memories in a MemOS server.
"""

# Drop-in Open WebUI tool (Workspace -> Tools -> + -> paste this file).
# Standard library only (urllib) plus pydantic, which Open WebUI already
# ships for Valves. Talks to the MemOS HTTP API (`memos-server`, default
# http://localhost:7400). Every failure is returned as a readable message,
# never a traceback, so the model can tell the user what to do.

from __future__ import annotations

import asyncio
import ipaddress
import json
import os
import socket
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Awaitable, Callable
from typing import Any

from pydantic import BaseModel, Field

EventEmitter = Callable[[dict[str, Any]], Awaitable[None]] | None

MEMORY_TYPES = ("fact", "preference", "context", "relationship", "entity", "custom")


def _validate_url(url: str) -> str:
    """SSRF guard: require http(s) with a host, and reject link-local /
    cloud-metadata addresses after DNS resolution. Loopback and private
    ranges stay allowed: MemOS usually runs on the same machine or LAN."""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"Unsupported MemOS URL (must be http/https with a host): {url!r}")
    try:
        infos = socket.getaddrinfo(
            parsed.hostname,
            parsed.port or (443 if parsed.scheme == "https" else 80),
            type=socket.SOCK_STREAM,
        )
    except socket.gaierror as exc:
        raise ValueError(f"Cannot resolve the MemOS host in {url!r}") from exc
    for info in infos:
        if ipaddress.ip_address(info[4][0]).is_link_local:
            raise ValueError(f"Refusing link-local/metadata address in {url!r} (SSRF guard)")
    return url


class MemOSUnavailableError(Exception):
    """MemOS could not be reached or rejected the request."""


class Tools:
    class Valves(BaseModel):
        MEMOS_URL: str = Field(
            default_factory=lambda: os.environ.get("MEMOS_URL", "http://localhost:7400"),
            description="MemOS server URL (start it with `memos-server`).",
        )
        MEMOS_API_KEY: str = Field(
            default_factory=lambda: os.environ.get("MEMOS_API_KEY", ""),
            description="Bearer token, if the server was started with MEMOS_API_KEY.",
        )
        MAX_RESULTS: int = Field(default=5, description="Memories returned per search.")
        TIMEOUT_SECONDS: float = Field(default=10.0, description="Per-request timeout.")

    def __init__(self) -> None:
        self.valves = self.Valves()
        # The tool emits its own citation events (memory id + score).
        self.citation = False

    # ------------------------------------------------------------------
    # Tools exposed to the model
    # ------------------------------------------------------------------

    async def search_memories(
        self,
        query: str,
        limit: int = 0,
        __event_emitter__: EventEmitter = None,
    ) -> str:
        """
        Search the user's long-term MemOS memory for facts, preferences and past context.
        Use it before answering personal questions or when earlier conversations may matter.

        :param query: What to look for, in natural language.
        :param limit: Maximum number of memories to return (default from settings).
        :return: Matching memories, each with its memory id and relevance score.
        """
        size = max(1, min(int(limit or self.valves.MAX_RESULTS), 50))
        try:
            hits = await self._call("POST", "/api/mem/search", {"query": query, "limit": size})
        except MemOSUnavailableError as exc:
            return str(exc)
        if not isinstance(hits, list) or not hits:
            return f'No memories found for "{query}".'

        lines = [f'Memories matching "{query}" (cite as [mem:<id>]):']
        for rank, hit in enumerate(hits, start=1):
            node = hit.get("node", hit) if isinstance(hit, dict) else {}
            memory_id = node.get("id", "?")
            score = float(hit.get("score", 0.0)) if isinstance(hit, dict) else 0.0
            content = str(node.get("content", "")).strip()
            lines.append(
                f"{rank}. {content} [mem:{memory_id}] (type: {node.get('type', 'fact')}, score: {score:.3f})"
            )
            if __event_emitter__:
                await __event_emitter__(
                    {
                        "type": "citation",
                        "data": {
                            "document": [content],
                            "metadata": [
                                {
                                    "source": f"mem:{memory_id}",
                                    "memory_id": memory_id,
                                    "score": round(score, 4),
                                }
                            ],
                            "source": {"name": f"MemOS mem:{memory_id} (score {score:.2f})"},
                        },
                    }
                )
        return "\n".join(lines)

    async def store_memory(
        self,
        content: str,
        memory_type: str = "fact",
        __user__: dict | None = None,
    ) -> str:
        """
        Save a durable fact or preference to the user's long-term MemOS memory.
        Only store things the user would want remembered in future conversations.

        :param content: The memory, as one self-contained sentence.
        :param memory_type: One of fact, preference, context, relationship, entity, custom.
        :return: Confirmation with the new memory id.
        """
        if not content or not content.strip():
            return "Nothing stored: the memory content was empty."
        metadata: dict[str, Any] = {"source": "openwebui"}
        if __user__ and __user__.get("id"):
            metadata["openwebui_user_id"] = __user__["id"]
        payload = {
            "content": content.strip(),
            "type": memory_type if memory_type in MEMORY_TYPES else "fact",
            "metadata": metadata,
        }
        try:
            result = await self._call("POST", "/api/mem/store", payload)
        except MemOSUnavailableError as exc:
            return str(exc)
        node = result.get("node", result) if isinstance(result, dict) else {}
        return f"Stored memory [mem:{node.get('id', '?')}]: {payload['content']}"

    async def memory_health(self) -> str:
        """
        Check that the MemOS memory server is reachable and report how many memories it holds.

        :return: Server status, version and memory count, or how to fix a connection problem.
        """
        try:
            health = await self._call("GET", "/health")
            count = await self._call("GET", "/api/mem/count")
        except MemOSUnavailableError as exc:
            return str(exc)
        version = health.get("version", "unknown") if isinstance(health, dict) else "unknown"
        status = health.get("status", "unknown") if isinstance(health, dict) else "unknown"
        # GET /api/mem/count answers {"count": N}.
        if isinstance(count, dict):
            count = count.get("count")
        return (
            f"MemOS {version} at {self.valves.MEMOS_URL.rstrip('/')}: status {status}, "
            f"{count if isinstance(count, int) else 'unknown'} memories stored."
        )

    # ------------------------------------------------------------------
    # HTTP
    # ------------------------------------------------------------------

    async def _call(self, method: str, path: str, data: dict[str, Any] | None = None) -> Any:
        return await asyncio.to_thread(self._request, method, path, data)

    def _request(self, method: str, path: str, data: dict[str, Any] | None) -> Any:
        base = self.valves.MEMOS_URL.rstrip("/")
        try:
            url = _validate_url(f"{base}{path}")
        except ValueError as exc:
            raise MemOSUnavailableError(
                f"MemOS is misconfigured: {exc}. Fix the MEMOS_URL valve."
            ) from exc
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if self.valves.MEMOS_API_KEY:
            headers["Authorization"] = f"Bearer {self.valves.MEMOS_API_KEY}"
        body = json.dumps(data).encode("utf-8") if data is not None else None
        request = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=self.valves.TIMEOUT_SECONDS) as response:
                raw = response.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            if exc.code == 401:
                raise MemOSUnavailableError(
                    "MemOS rejected the request (401 Unauthorized). Set the MEMOS_API_KEY valve "
                    "to the key the server was started with."
                ) from exc
            detail = exc.read().decode("utf-8", "replace")[:300]
            raise MemOSUnavailableError(
                f"MemOS returned HTTP {exc.code} for {path}: {detail}"
            ) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            raise MemOSUnavailableError(
                f"MemOS is not reachable at {base} ({reason}). Start it with `memos-server` "
                "(pip install mem-os-python), or point the MEMOS_URL valve at a running server. "
                "From a Docker container, use http://host.docker.internal:7400."
            ) from exc
        try:
            return json.loads(raw) if raw else None
        except ValueError as exc:
            raise MemOSUnavailableError(
                f"MemOS sent a response that is not JSON for {path}."
            ) from exc
