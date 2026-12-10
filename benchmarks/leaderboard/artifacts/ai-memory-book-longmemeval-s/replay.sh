#!/usr/bin/env bash
set -euo pipefail
LME_REPLAY_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
LME_PYTHON="${LME_PYTHON:-python3}"
export PYTHONDONTWRITEBYTECODE=1
export MEMORY_BOOK_TEXT_BACKEND=native
"$LME_PYTHON" "$LME_REPLAY_DIR/verify.py"
"$LME_PYTHON" "$LME_REPLAY_DIR/download.py"
for LME_RUN_NUMBER in 1 2 3; do
    "$LME_PYTHON" "$LME_REPLAY_DIR/run.py" full --run "$LME_RUN_NUMBER"
done
node "$LME_REPLAY_DIR/summarize.mjs"
