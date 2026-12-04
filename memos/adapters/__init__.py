"""Framework adapters for MemOS.

Each adapter lives in its own module and imports its framework only when
that module loads, so ``import memos.adapters`` never requires an optional
dependency. The names below resolve lazily on first access::

    from memos.adapters import MemOSPydanticMemory  # needs pydantic-ai
"""

from __future__ import annotations

from importlib import import_module
from typing import Any

# public name -> (module, attribute in that module)
_LAZY_EXPORTS = {
    "MemOSPydanticMemory": ("memos.adapters.pydantic_ai", "MemOSPydanticMemory"),
    "MemOSLlamaIndexMemory": ("memos.adapters.llamaindex", "MemOSMemory"),
    "MemOSMemoryBlock": ("memos.adapters.llamaindex", "MemOSMemoryBlock"),
}

__all__ = sorted(_LAZY_EXPORTS)


def __getattr__(name: str) -> Any:
    target = _LAZY_EXPORTS.get(name)
    if target is None:
        raise AttributeError(f"module 'memos.adapters' has no attribute {name!r}")
    module, attribute = target
    return getattr(import_module(module), attribute)
