#!/usr/bin/env bash
# Restore exact original evidence externally, then run the unchanged original launcher.
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
AI_MEMORY_BOOK_PACK_PYTHON="${AI_MEMORY_BOOK_RESTORE_PYTHON:-${LME_PYTHON:-${PYTHON312:-python3}}}"
AI_MEMORY_BOOK_PACK_SCRIPT="$("$AI_MEMORY_BOOK_PACK_PYTHON" -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve().parent.parent / "ai-memory-book-evidence" / "restore.py")' "${BASH_SOURCE[0]}")"
exec "$AI_MEMORY_BOOK_PACK_PYTHON" "$AI_MEMORY_BOOK_PACK_SCRIPT" --run ai-memory-book-longmemeval-s --entrypoint replay.sh -- "$@"
