#!/usr/bin/env bash
# Run from a clean MemOS checkout with the submitted artifact directory present.
# Prerequisites: bash, git, uv, a C compiler, Node24, and network for public pins.
set -euo pipefail
LME_ARTIFACT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
LME_CORE_COMMIT=856775d4e0d7fde81fb7ccc922b9922dff2cdd7f
node -e 'if (Number(process.versions.node.split(".")[0]) < 24) { throw new Error("Node24 or later is required"); }'
command -v git >/dev/null
command -v uv >/dev/null
LME_BOOTSTRAP_PYTHON="${LME_BOOTSTRAP_PYTHON:-python3}"
export PYTHONDONTWRITEBYTECODE=1
LME_WORK="$("$LME_BOOTSTRAP_PYTHON" - "$LME_ARTIFACT_DIR" "${1:?provide a fresh output directory}" <<'PYCODE'
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from artifact_io import require_new
path = require_new(sys.argv[2])
path.mkdir(parents=True, exist_ok=False)
print(path)
PYCODE
)"
LME_CORE="$LME_WORK/core"
git init -q "$LME_CORE"
git -C "$LME_CORE" remote add origin https://github.com/Afloat16/AI-Memory-Book.git
git -C "$LME_CORE" sparse-checkout init --cone
git -C "$LME_CORE" sparse-checkout set src
git -C "$LME_CORE" fetch --no-tags --depth=1 --filter=blob:none origin "$LME_CORE_COMMIT"
git -C "$LME_CORE" checkout --detach FETCH_HEAD
test "$(git -C "$LME_CORE" rev-parse HEAD)" = "$LME_CORE_COMMIT"
uv venv --python 3.12 "$LME_WORK/venv"
LME_PYTHON="$LME_WORK/venv/bin/python"
export PYTHONDONTWRITEBYTECODE=1
export MEMORY_BOOK_TEXT_BACKEND=native
export CC="${CC-cc}"
MEMORY_BOOK_BUILD_NATIVE=1 uv pip install --python "$LME_PYTHON" --no-deps "$LME_CORE"
LME_PYTHON="$LME_PYTHON" bash "$LME_ARTIFACT_DIR/replay.sh" "$LME_WORK/results"
