#!/usr/bin/env bash
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
CONVOMEM_PYTHON312="${PYTHON312:-python3.12}"
CONVOMEM_BUNDLE_ROOT="$("$CONVOMEM_PYTHON312" -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve().parent)' "${BASH_SOURCE[0]}")"
exec "$CONVOMEM_PYTHON312" "$CONVOMEM_BUNDLE_ROOT/bootstrap.py" "$@"
