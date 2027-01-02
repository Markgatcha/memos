"""Small shared checks for the portable, frozen hybrid replay package."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
from pathlib import Path
from typing import Any

BUNDLE = Path(__file__).resolve().parent
SOURCE_REPOSITORY = "https://github.com/Afloat16/AI-Memory-Book.git"
SOURCE_COMMIT = "653dce2fc023fadbf422fb77e62c09f6017edc17"
CORE_COMMIT = "856775d4e0d7fde81fb7ccc922b9922dff2cdd7f"
MEMOS_REPOSITORY = "https://github.com/Markgatcha/memos.git"
MEMOS_COMMIT = "aa01c7e9efddf81a2b0ab75747315ca7431a7ebc"
REPORT = Path("benchmarks/reports/round4-20261211/dialogue")
FREEZE_SHA256 = "4507d22393a20ce7401e81186c464161d34bdebb0213c0cf2be8c37b1593b16a"
DATASET = Path("scripts/dataset/locomo/data/locomo10.json")
SCORER = Path("scripts/lib/bench-metrics.ts")
REQUIREMENTS = ("onnxruntime==1.24.3", "tokenizers==0.22.2", "numpy==2.4.3")


def digest(path: Path) -> str:
    """Hash a file without holding model weights in memory."""
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_json(path: Path) -> Any:
    """Reject non-JSON NaN/Infinity values in receipts."""

    def invalid(value: str) -> None:
        raise ValueError(f"Non-finite JSON constant in {path}: {value}")

    return json.loads(path.read_text(), parse_constant=invalid)


def write_json(path: Path, value: Any) -> None:
    """Create a receipt without replacing an existing file."""
    with path.open("x") as stream:
        json.dump(value, stream, indent=2, allow_nan=False)
        stream.write("\n")


def load_freeze() -> dict:
    """Load only the already frozen scientific configuration."""
    path = BUNDLE / "hybrid-freeze.json"
    if digest(path) != FREEZE_SHA256:
        raise ValueError("Packaged hybrid freeze changed")
    freeze = read_json(path)
    if freeze["coreCommit"] != CORE_COMMIT or freeze["upstreamCommit"] != MEMOS_COMMIT:
        raise ValueError("Frozen core/input commits changed")
    return freeze


def overlaps(first: Path, second: Path) -> bool:
    """Whether two resolved paths contain or equal one another."""
    return first == second or first.is_relative_to(second) or second.is_relative_to(first)


def destination(path: Path, protected: tuple[Path, ...] = (), *, fresh: bool = True) -> Path:
    """Reject reference writes and aliases, including symlinked parent paths."""
    if path.is_symlink() or (fresh and path.exists()):
        raise ValueError(f"Choose a fresh destination, not an existing path or symlink: {path}")
    resolved = path.resolve()
    artifacts = BUNDLE.parent
    generated = BUNDLE / "replay-work"
    if artifacts.is_relative_to(resolved):
        raise ValueError("Destination contains reference artifacts")
    if resolved.is_relative_to(artifacts) and not resolved.is_relative_to(generated):
        raise ValueError("Destination is inside reference artifacts")
    if any(overlaps(resolved, item.resolve()) for item in protected):
        raise ValueError("Destination aliases a source, runtime, or input path")
    return resolved


def git_head(path: Path) -> str:
    """Read the actual checkout commit."""
    return subprocess.check_output(["git", "-C", str(path), "rev-parse", "HEAD"], text=True).strip()


def managed_directory(root: Path, relative: str | Path) -> Path:
    """Create a generated directory only through real, nonsymlink parents."""
    if root.is_symlink():
        raise ValueError("Managed directory root must not be a symlink")
    relative = Path(relative)
    if relative.is_absolute() or ".." in relative.parts:
        raise ValueError("Managed directory must stay inside its work root")
    current = root
    for part in relative.parts:
        current /= part
        if current.is_symlink():
            raise ValueError("Managed directory parent must not be a symlink: " + str(current))
    current.mkdir(parents=True, exist_ok=True)
    return current


def verify_inputs(source: Path, memos: Path, freeze: dict) -> None:
    """Verify immutable source commits and every frozen runtime file/input."""
    if git_head(source) != SOURCE_COMMIT or git_head(memos) != MEMOS_COMMIT:
        raise ValueError("Experiment or MemOS checkout is not at the required immutable commit")
    if digest(source / REPORT / "hybrid-freeze.json") != FREEZE_SHA256:
        raise ValueError("Experiment freeze differs from the package")
    for name, expected in freeze["sourceHashes"].items():
        if digest(source / name) != expected:
            raise ValueError("Frozen experiment file changed: " + name)
    for name, expected in ((DATASET, freeze["datasetSha256"]), (SCORER, freeze["metricsSha256"])):
        if digest(memos / name) != expected:
            raise ValueError("Pinned benchmark input changed: " + str(name))


def node_version(node: str) -> str:
    """Require the same Node major used for the frozen TypeScript scorer."""
    version = subprocess.check_output([node, "--version"], text=True).strip()
    if version.lstrip("v").split(".")[0] != "24":
        raise ValueError("Node.js 24 is required")
    return version


def clean_environment(source: Path | None = None) -> dict[str, str]:
    """Keep inherited Python paths and optimization out of the replay."""
    env = os.environ.copy()
    env.pop("PYTHONHOME", None)
    env.pop("PYTHONPATH", None)
    env.update(
        PYTHONDONTWRITEBYTECODE="1",
        PYTHONOPTIMIZE="0",
        MEMORY_BOOK_TEXT_BACKEND="native",
        TOKENIZERS_PARALLELISM="false",
        ORT_DISABLE_TELEMETRY="1",
    )
    if source is not None:
        env["PYTHONPATH"] = str(source)
    return env


def model_entries(freeze: dict) -> list[tuple[str, str, dict, str]]:
    """Normalize the two existing model manifest formats without rewriting them."""
    entries = []
    for family, identity in freeze["models"].items():
        files = identity["files"]
        pairs = (
            files.items()
            if isinstance(files, dict)
            else ((entry["path"], entry) for entry in files)
        )
        for name, entry in pairs:
            url = (
                f"https://huggingface.co/{identity['repository']}/resolve/"
                f"{identity['revision']}/{entry.get('source', name)}"
            )
            entries.append((family, name, entry, url))
    return entries
