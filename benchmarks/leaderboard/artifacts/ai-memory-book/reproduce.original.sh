#!/usr/bin/env bash
# Execute from a fresh MemOS checkout with the PR applied.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -- "${1:?provide a fresh work directory}"
work=$(cd "$1" && pwd)
core="$work/core"
git init -q "$core"
git -C "$core" remote add origin https://github.com/Afloat16/AI-Memory-Book.git
git -C "$core" sparse-checkout init --cone
git -C "$core" sparse-checkout set src
git -C "$core" fetch --no-tags --depth=1 --filter=blob:none origin 856775d4e0d7fde81fb7ccc922b9922dff2cdd7f
git -C "$core" checkout --detach FETCH_HEAD
uv venv --python 3.12 "$work/venv"
export PYTHON="$work/venv/bin/python"
export PYTHONDONTWRITEBYTECODE=1
export CC="${CC:-gcc}"
MEMORY_BOOK_BUILD_NATIVE=1 uv pip install --python "$PYTHON" --no-deps "$core"
mkdir "$work/check"
cp "$here"/{replay.mjs,dialogue.py,search.py,measurement.json} "$work/check/"
for i in 1 2 3; do
    gzip -dc "$here/questions-$i.jsonl.gz" > "$work/check/questions-$i.jsonl"
done
node "$work/check/replay.mjs" "$work/results" --verify
