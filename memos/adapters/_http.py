"""
Shared MemOS HTTP client for the Python framework adapters.

Standard library only (``urllib``), same contract as the client inside
``memos/adapters/langchain.py``: requests go to a running MemOS server
(``memos-server``, from ``pip install mem-os-python``), the URL passes the SSRF
guard, and an unreachable server raises ``ConnectionError`` with a
readable hint instead of a raw ``URLError``.

Nothing here touches the network at import or construction time.
"""

from __future__ import annotations

import ipaddress
import json
import math
import os
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

DEFAULT_URL = "http://localhost:7400"


def validate_url(url: str) -> str:
    """SSRF guard: require http(s) with a host, and reject requests to
    link-local / cloud-metadata addresses after DNS resolution.

    Loopback and private ranges are intentionally allowed — this is a
    local-first product whose services live on the user's own machine.
    """
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"Unsupported URL (must be http/https with a host): {url!r}")
    try:
        infos = socket.getaddrinfo(
            parsed.hostname,
            parsed.port or (443 if parsed.scheme == "https" else 80),
            type=socket.SOCK_STREAM,
        )
    except socket.gaierror as exc:
        raise ValueError(f"Cannot resolve host in URL: {url!r}") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_link_local:
            raise ValueError(
                f"Refusing request to link-local/metadata address {ip} (SSRF guard): {url!r}"
            )
    return url


_PUNCT = re.compile(r"""([.,;:!?"'(){}\[\]])""")


def estimate_tokens(text: str) -> int:
    """Token estimate matching ``estimateTokens`` in ``src/context-pack.ts``.

    Splits on whitespace and punctuation; words up to 8 characters count as
    one token, longer ones as ``ceil(len / 4)``. Within ~10% of tiktoken for
    English text, with no dependency.
    """
    if not text:
        return 0
    count = 0
    for tok in _PUNCT.sub(r" \1 ", text).split():
        count += 1 if len(tok) <= 8 else math.ceil(len(tok) / 4)
    return count


class MemOSHTTPError(RuntimeError):
    """The MemOS server answered with an HTTP error status."""

    def __init__(self, status: int, detail: str, path: str) -> None:
        super().__init__(f"MemOS {path} failed with HTTP {status}: {detail}")
        self.status = status
        self.detail = detail
        self.path = path


class MemOSClient:
    """Minimal JSON client for the MemOS REST API (``/api/mem/*``)."""

    def __init__(
        self,
        memos_url: str | None = None,
        *,
        api_key: str | None = None,
        timeout: float = 30.0,
    ) -> None:
        """
        Args:
            memos_url: Server URL. Defaults to ``$MEMOS_URL`` or
                ``http://localhost:7400``.
            api_key: Bearer token for servers started with ``MEMOS_API_KEY``.
                Defaults to ``$MEMOS_API_KEY``; omitted when empty.
            timeout: Per-request timeout in seconds.
        """
        self.memos_url = (memos_url or os.environ.get("MEMOS_URL") or DEFAULT_URL).rstrip("/")
        self.api_key = api_key if api_key is not None else os.environ.get("MEMOS_API_KEY", "")
        self.timeout = timeout

    # -- endpoints ---------------------------------------------------------

    def store(self, content: str, **kwargs: Any) -> dict[str, Any]:
        """Store a memory; returns the created node."""
        result = self.post("/api/mem/store", {"content": content, **kwargs})
        if isinstance(result, dict) and isinstance(result.get("node"), dict):
            return result["node"]
        return result if isinstance(result, dict) else {}

    def search(self, query: str, limit: int = 5, **kwargs: Any) -> list[dict[str, Any]]:
        """Search memories; returns ``[{"node": {...}, "score": float}, ...]``."""
        result = self.post("/api/mem/search", {"query": query, "limit": limit, **kwargs})
        return result if isinstance(result, list) else []

    def retrieve(self, memory_id: str) -> dict[str, Any] | None:
        """Fetch one memory by id, or ``None`` when it does not exist."""
        try:
            result = self.post("/api/mem/retrieve", {"id": memory_id})
        except MemOSHTTPError as exc:
            if exc.status == 404:
                return None
            raise
        return result if isinstance(result, dict) else None

    def forget(self, memory_id: str) -> bool:
        """Delete a memory. Returns ``False`` when it did not exist."""
        try:
            self.post("/api/mem/forget", {"id": memory_id})
        except MemOSHTTPError as exc:
            if exc.status == 404:
                return False
            raise
        return True

    def context_pack(self, query: str, token_budget: int, **kwargs: Any) -> dict[str, Any]:
        """Token-budgeted, citable slice of memory for prompt injection."""
        payload = {"query": query, "token_budget": token_budget, "format": "json", **kwargs}
        result = self.post("/api/mem/context-pack", payload)
        return result if isinstance(result, dict) else {}

    def health(self) -> dict[str, Any]:
        """``GET /health`` (public even when the server requires a key)."""
        result = self.request("GET", "/health")
        return result if isinstance(result, dict) else {}

    # -- transport ---------------------------------------------------------

    def post(self, path: str, data: dict[str, Any]) -> Any:
        """POST JSON to the server and decode the JSON reply."""
        return self.request("POST", path, data)

    def request(self, method: str, path: str, data: dict[str, Any] | None = None) -> Any:
        """Send one request. Raises ``ConnectionError`` when the server is
        unreachable and :class:`MemOSHTTPError` on an HTTP error status."""
        url = validate_url(f"{self.memos_url}{path}")
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        body = json.dumps(data).encode("utf-8") if data is not None else None
        req = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")
            try:
                parsed = json.loads(detail)
                if isinstance(parsed, dict) and "detail" in parsed:
                    detail = json.dumps(parsed["detail"])
            except ValueError:
                pass
            raise MemOSHTTPError(exc.code, detail, path) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            raise ConnectionError(
                f"Cannot reach MemOS at {self.memos_url} ({reason}). "
                "Start it with: memos-server (pip install mem-os-python)"
            ) from exc
        return json.loads(raw) if raw else None


def node_of(hit: dict[str, Any]) -> dict[str, Any]:
    """The memory node inside a search hit (``{"node": ..., "score": ...}``)."""
    node = hit.get("node", hit)
    return node if isinstance(node, dict) else {}
