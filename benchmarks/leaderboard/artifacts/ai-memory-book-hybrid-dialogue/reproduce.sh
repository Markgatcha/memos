#!/usr/bin/env bash
set -euo pipefail
HYBRID_PYTHON312="${PYTHON312:-python3.12}"
# Resolve the script itself so invocation through a symlink still finds its bundle.
HYBRID_BUNDLE_ROOT="$("$HYBRID_PYTHON312" -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve().parent)' "${BASH_SOURCE[0]}")"
exec "$HYBRID_PYTHON312" "$HYBRID_BUNDLE_ROOT/bootstrap.py" "$@"
