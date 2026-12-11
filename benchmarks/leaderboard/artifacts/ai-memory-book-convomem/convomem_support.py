"""Portable bindings around unchanged frozen ConvoMem workers and scorers."""

from __future__ import annotations

import copy
import hashlib
import importlib.util
import json
import shutil
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

BUNDLE = Path(__file__).resolve().parent
SIBLING = BUNDLE.parent / "ai-memory-book-hybrid-dialogue"
SOURCE_COMMIT = "7f0c51499cdb6cac509150d5272edbd6a1effa75"
CORE_COMMIT = "856775d4e0d7fde81fb7ccc922b9922dff2cdd7f"
MEMOS_COMMIT = "aa01c7e9efddf81a2b0ab75747315ca7431a7ebc"
REPORT = Path("benchmarks/reports/round4-20261211/convomem")
FREEZES = {
    "native": "894e94fde21b36823db8fcc7fd1b1695e8492d686990675dbf3002cb01e7ee32",
    "hybrid": "7e26fd7ab6c30a689a1ed0f6d1911ca319a4dc18734f3610ae2134065f0f9597",
}
HELPERS = {
    "bootstrap.py": "caccce52e2682195386b5f6650fb2a64c1069e4a1a7b05fc3632a1c2c61c33ac",
    "replay_support.py": "d28b6f42e6a4aafa60944729b038b4ea36f61d5e0e3e199e9a7b732d49f8c620",
}


def require(condition: bool, message: str) -> None:
    """Retain validation when Python optimization is enabled."""
    if not condition:
        raise ValueError(message)


def digest(path: Path) -> str:
    """Hash bytes without loading whole model files."""
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def load_helpers():
    """Reuse only byte-pinned setup utilities from the immutable sibling bundle."""
    for name, expected in HELPERS.items():
        require(digest(SIBLING / name) == expected, "Portable setup dependency changed: " + name)
    sys.path.insert(0, str(SIBLING))
    try:
        import replay_support

        require(
            Path(replay_support.__file__).resolve() == SIBLING / "replay_support.py",
            "A different replay_support module is already loaded",
        )
        spec = importlib.util.spec_from_file_location(
            "pinned_dialogue_bootstrap", SIBLING / "bootstrap.py"
        )
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return replay_support, module
    finally:
        sys.path.pop(0)


support, setup = load_helpers()


def original_freezes() -> dict:
    """Read the archived freezes without changing any archived runtime identity."""
    result = {}
    for variant, expected in FREEZES.items():
        path = BUNDLE / "freezes" / f"{variant}-original.json"
        require(digest(path) == expected, "Original experiment freeze changed: " + variant)
        value = support.read_json(path)
        require(
            value["coreCommit"] == CORE_COMMIT and value["upstreamCommit"] == MEMOS_COMMIT,
            "Wrong core or official-input pin",
        )
        result[variant] = value
    require(
        result["hybrid"]["protocol"]["sourceInputFreezeSha256"] == FREEZES["native"],
        "Hybrid no longer references the original native experiment",
    )
    require(
        digest(BUNDLE / "source-manifest.json")
        == result["native"]["inputs"]["sourceManifestSha256"]
        and digest(BUNDLE / "input-preflight.json") == result["native"]["inputPreflightSha256"],
        "Packaged input provenance changed",
    )
    return result


def destination(path: Path, protected: tuple[Path, ...] = (), *, fresh: bool = True) -> Path:
    """Reject output/source aliases and writes into any reference artifact bundle."""
    require(
        not path.is_symlink() and not (fresh and path.exists()),
        "Choose a fresh nonsymlink destination",
    )
    path = path.resolve()
    require(not BUNDLE.parent.is_relative_to(path), "Destination contains reference artifacts")
    require(
        not path.is_relative_to(BUNDLE.parent) or path.is_relative_to(BUNDLE / "replay-work"),
        "Destination is inside reference artifacts",
    )
    require(
        not any(support.overlaps(path, item.resolve()) for item in protected),
        "Destination aliases an input, source or runtime",
    )
    return path


def closure(freezes: dict) -> dict[str, str]:
    """Combine scientific and archived-reference files, rejecting inconsistent pins."""
    files = {}
    for freeze in freezes.values():
        for group in ("sourceHashes", "referenceFiles"):
            for name, expected in freeze.get(group, {}).items():
                require(name not in files or files[name] == expected, "Inconsistent source closure")
                files[name] = expected
    files[str(REPORT / "freeze.json")] = FREEZES["native"]
    files[str(REPORT / "hybrid-transfer/freeze.json")] = FREEZES["hybrid"]
    return files


def verify_source(source: Path, freezes: dict) -> None:
    """Check the immutable source revision and complete scientific/reference closure."""
    require(
        support.git_head(source) == SOURCE_COMMIT,
        "ConvoMem source checkout must match the immutable source pin",
    )
    for name, expected in closure(freezes).items():
        require(digest(source / name) == expected, "Frozen source/reference differs: " + name)


def verify_inputs(cache: Path, freezes: dict) -> dict:
    """Verify all six raw files and the exact source-only/evaluation-only split."""
    frozen = freezes["native"]["inputs"]
    manifest_path = cache / "source-manifest.json"
    require(
        digest(manifest_path) == frozen["sourceManifestSha256"], "Pinned input provenance changed"
    )
    manifest = support.read_json(manifest_path)
    require(
        manifest["revision"] == "e3e9b39115b02346824c70d349350de738f8be41"
        and manifest["officialCommit"] == MEMOS_COMMIT,
        "Wrong public sample revision",
    )
    require(len(manifest["rawFiles"]) == 6, "All six original sample files are required")
    for item in manifest["rawFiles"]:
        path = cache / "raw" / (item["category"] + ".json")
        require(
            path.stat().st_size == item["bytes"] and digest(path) == item["sha256"],
            "Raw dataset file differs: " + item["category"],
        )
    for name, pin in manifest["officialFiles"].items():
        path = cache / "official" / name
        require(
            path.stat().st_size == pin["bytes"] and digest(path) == pin["sha256"],
            "Official source/reference changed: " + name,
        )
    for name, key in (
        ("source-only.json", "sourceOnly"),
        ("evaluation-only.json", "evaluationOnly"),
    ):
        path = cache / name
        require(
            path.stat().st_size == frozen[key]["bytes"] and digest(path) == frozen[key]["sha256"],
            "Original source/evaluation split changed",
        )
    require(
        digest(cache / "input-preflight.json") == freezes["native"]["inputPreflightSha256"],
        "Original 525-question source/gold parity record changed",
    )
    return manifest


def runtime_probe(python: str, source: Path, freezes: dict, neural: bool, env: dict) -> dict:
    """Read the actual loaded binary after verifying every pinned core source."""
    probe = r"""
import hashlib, importlib.metadata, json, pathlib, platform, sys
import memory_book
from memory_book._text_backend import NATIVE
task = json.load(sys.stdin)
if NATIVE is None or sys.version_info[:2] != (3, 12) or memory_book.__version__ != '0.13.0':
    raise RuntimeError('Python3.12 and the pinned native core are mandatory')
root = pathlib.Path(memory_book.__file__).resolve().parent
for name, expected in task['coreSourceHashes'].items():
    if hashlib.sha256((root / name).read_bytes()).hexdigest() != expected:
        raise RuntimeError('Loaded core source differs: ' + name)
binary = pathlib.Path(NATIVE.__file__).resolve()
result = {'python':sys.version, 'platform':platform.platform(), 'machine':platform.machine(),
          'memoryBookVersion':memory_book.__version__, 'nativeBinary':str(binary),
          'nativeBinarySha256':hashlib.sha256(binary.read_bytes()).hexdigest(),
          'coreSourceHashesVerified':len(task['coreSourceHashes'])}
if task['neural']:
    result['packages'] = {name:importlib.metadata.version(name) for name in ('onnxruntime','tokenizers','numpy')}
    if any(value != task['pins'][name] for name,value in result['packages'].items()):
        raise RuntimeError('Wrong frozen numerical runtime')
print(json.dumps(result))
"""
    request = {
        "coreSourceHashes": freezes["native"]["coreSourceHashes"],
        "neural": neural,
        "pins": freezes["hybrid"]["runtime"],
    }
    runtime = json.loads(
        subprocess.check_output(
            [python, "-c", probe], input=json.dumps(request), env=env, cwd=source, text=True
        )
    )
    runtime["node"] = support.node_version("node")
    return runtime


def scientific_projection(freeze: dict, variant: str) -> dict:
    """Only local binary/full-version metadata may differ from the archived freeze."""
    value = copy.deepcopy(freeze)
    value.pop("portableExecution", None)
    keys = (
        ("nativeBinarySha256", "python", "node")
        if variant == "native"
        else ("nativeBinarySha256", "pythonFullVersion")
    )
    for key in keys:
        value["runtime"].pop(key, None)
    return value


def execution_freeze(original: dict, variant: str, runtime: dict) -> dict:
    """Bind a new local execution; never relabel an old compiled binary or receipt."""
    require(
        runtime["python"].startswith("3.12.") and runtime["node"].startswith("v24."),
        "Unsupported local interpreter/scorer runtime",
    )
    require(
        runtime["memoryBookVersion"] == "0.13.0" and runtime["coreSourceHashesVerified"] == 32,
        "Incomplete pinned core verification",
    )
    value = copy.deepcopy(original)
    value["runtime"]["nativeBinarySha256"] = runtime["nativeBinarySha256"]
    if variant == "native":
        value["runtime"].update(python=runtime["python"], node=runtime["node"])
    else:
        value["runtime"]["pythonFullVersion"] = runtime["python"]
        require(
            all(
                runtime.get("packages", {}).get(name) == original["runtime"][name]
                for name in ("onnxruntime", "tokenizers", "numpy")
            ),
            "Wrong numerical runtime",
        )
    value["portableExecution"] = {
        "status": "New local runtime binding, not the archived experiment freeze",
        "createdAtUTC": datetime.now(UTC).isoformat(),
        "originalFreezeSha256": FREEZES[variant],
        "originalNativeBinarySha256": original["runtime"]["nativeBinarySha256"],
        "actualRuntime": runtime,
        "note": "Original experiment timestamps/storage metadata remain historical context. This local runtime binding is created before queries; fresh started/completion receipts identify the new execution.",
    }
    require(
        scientific_projection(value, variant) == scientific_projection(original, variant),
        "Portable binding changed scientific source/model/config/data/reference fields",
    )
    return value


def make_mirror(source: Path, target: Path, original: dict, variant: str, bound: dict) -> Path:
    """Keep scorer bytes and relative paths intact in a separate generated tree."""
    require(not target.exists() and not target.is_symlink(), "Execution mirror must be fresh")
    require(
        not support.overlaps(source.resolve(), target.resolve()), "Mirror aliases immutable source"
    )
    require(
        scientific_projection(bound, variant) == scientific_projection(original, variant),
        "Execution mirror would change a scientific field",
    )
    if bound != original:
        require(
            bound.get("portableExecution", {}).get("originalFreezeSha256") == FREEZES[variant],
            "A local runtime binding must identify its unchanged original freeze",
        )
    files = {**original["sourceHashes"], **original.get("referenceFiles", {})}
    for name, expected in files.items():
        require(digest(source / name) == expected, "Source changed before mirror creation: " + name)
        destination_file = target / name
        destination_file.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / name, destination_file)
    directory = target / REPORT / ("hybrid-transfer" if variant == "hybrid" else "")
    if bound == original:
        shutil.copyfile(BUNDLE / "freezes" / f"{variant}-original.json", directory / "freeze.json")
    else:
        support.write_json(directory / "freeze.json", bound)
    for name, expected in files.items():
        require(digest(target / name) == expected, "Mirror changed frozen file bytes: " + name)
    return directory


def verify_models(root: Path, freeze: dict) -> None:
    """Read shared model caches without changing or repairing their contents."""
    require(
        support.read_json(root / "reranker/manifest.json") == freeze["models"]["reranker"],
        "Reranker identity differs",
    )
    for family, name, pin, _ in support.model_entries(freeze):
        path = root / family / name
        require(
            path.stat().st_size == pin["bytes"] and digest(path) == pin["sha256"],
            "Frozen model bytes differ: " + family + "/" + name,
        )
