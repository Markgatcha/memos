#!/usr/bin/env bash
# One command from a clean clone: fetch pinned inputs, build native, run three times.
set -euo pipefail
DIALOGUE_BUNDLE_ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
DIALOGUE_PYTHON312="${PYTHON312:-python3.12}"
exec "$DIALOGUE_PYTHON312" "$DIALOGUE_BUNDLE_ROOT/bootstrap.py" "$@"
