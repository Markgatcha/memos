"""Framework adapters for MemOS.

Each adapter lives in its own module and imports its framework only when
that module loads, so ``import memos.adapters`` never requires an optional
dependency. The names below resolve lazily on first access::

    from memos.adapters import MemOSPydanticMemory  # needs pydantic-ai
"""

from __future__ import annotations

from importlib import import_module
from typing import Any

_LAZY_EXPORTS = {
    "MemOSPydanticMemory": "memos.adapters.pydantic_ai",
}

__all__ = sorted(_LAZY_EXPORTS)


def __getattr__(name: str) -> Any:
    module = _LAZY_EXPORTS.get(name)
    if module is None:
        raise AttributeError(f"module 'memos.adapters' has no attribute {name!r}")
    return getattr(import_module(module), name)
