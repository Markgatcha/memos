"""Packaging-only path and no-clobber publication helpers."""
import hashlib
import json
import os
from pathlib import Path
import tempfile

ROOT = Path(__file__).resolve().parent


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def outside_artifacts(path):
    path = Path(path).expanduser().resolve()
    require(not path.is_relative_to(ROOT), "Output must be outside the reference artifact directory")
    return path


def require_new(path):
    original = Path(path).expanduser()
    if original.exists() or original.is_symlink():
        raise FileExistsError(f"Output already exists: {original}")
    return outside_artifacts(original)


def publish_file(temporary, destination):
    """Atomically link a complete file into place; never replace an existing path."""
    destination = require_new(destination)
    os.link(temporary, destination)
    return destination


def atomic_write(path, data):
    path = require_new(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        publish_file(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def write_json(path, value):
    atomic_write(path, (json.dumps(value, indent=2, allow_nan=False) + "\n").encode())


def load_json(path):
    def reject_constant(value):
        raise ValueError(f"Non-finite JSON value: {value}")
    with Path(path).open(encoding="utf-8") as source:
        return json.load(source, parse_constant=reject_constant)
