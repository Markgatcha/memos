#!/usr/bin/env bash
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
CONVOMEM_CONTEXT_PYTHON="${AI_MEMORY_BOOK_RESTORE_PYTHON:-${PYTHON312:-python3.12}}"
CONVOMEM_CONTEXT_ROOT="$("$CONVOMEM_CONTEXT_PYTHON" -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve().parent)' "${BASH_SOURCE[0]}")"
exec "$CONVOMEM_CONTEXT_PYTHON" -B "$CONVOMEM_CONTEXT_ROOT/bootstrap.py" "$@"
