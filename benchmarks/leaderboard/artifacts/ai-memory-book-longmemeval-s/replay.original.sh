#!/usr/bin/env bash
# Reuse a verified native environment; always write to a fresh external directory.
set -euo pipefail
LME_REPLAY_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
LME_PYTHON="${LME_PYTHON:-python3}"
export PYTHONDONTWRITEBYTECODE=1
export MEMORY_BOOK_TEXT_BACKEND=native
LME_REQUESTED_OUTPUT="${1:?provide a fresh output directory outside the reference artifacts}"
node -e 'if (Number(process.versions.node.split(".")[0]) < 24) throw new Error("Node24 or later is required");'
LME_OUTPUT="$("$LME_PYTHON" - "$LME_REPLAY_DIR" "$LME_REQUESTED_OUTPUT" <<'PY'
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from artifact_io import require_new
path = require_new(sys.argv[2])
path.mkdir(parents=True, exist_ok=False)
print(path)
PY
)"
"$LME_PYTHON" "$LME_REPLAY_DIR/verify.py" --output "$LME_OUTPUT/runtime-verification.json"
if [[ -n "${LME_DATA_FILE:-}" ]]; then
    LME_DATA="$LME_DATA_FILE"
else
    "$LME_PYTHON" "$LME_REPLAY_DIR/download.py" --output-dir "$LME_OUTPUT/data"
    LME_DATA="$LME_OUTPUT/data/longmemeval_s.json.gz"
fi
for LME_RUN_NUMBER in 1 2 3; do
    "$LME_PYTHON" "$LME_REPLAY_DIR/run.py" full --run "$LME_RUN_NUMBER" --data-file "$LME_DATA" --output-dir "$LME_OUTPUT"
done
node "$LME_REPLAY_DIR/summarize.mjs" --output "$LME_OUTPUT/measurement.json" --runtime "$LME_OUTPUT/runtime-verification.json" "$LME_OUTPUT/full-1.jsonl.gz" "$LME_OUTPUT/full-2.jsonl.gz" "$LME_OUTPUT/full-3.jsonl.gz"
"$LME_PYTHON" "$LME_REPLAY_DIR/check_replay.py" "$LME_REPLAY_DIR/measurement.json" "$LME_OUTPUT/measurement.json"
