"""Development first80; explicit frozen-config gate before accessing all500."""
import sys
sys.dont_write_bytecode = True
import argparse
import gzip
import itertools
from contextlib import ExitStack
import json
import os
from pathlib import Path
import subprocess
import time
import tempfile

from session_retrieval import SessionMemory
from artifact_io import outside_artifacts, publish_file, require, require_new
from download import verify_dataset
from verify import verify_sources

ROOT = Path(__file__).resolve().parent
CONFIGS = {
    "session1": {"session1": 1},
    "session2": {"session2": 1},
    "bm25": {"bm25": 1},
    "window1": {"window1": 1},
    "window2": {"window2": 1},
    "coverage": {"session1": .5, "window1": .5},
    "rarity": {"session2": .5, "window2": .5},
    "hybrid": {"session1": .35, "window1": .35, "bm25": .3},
    "rare_hybrid": {"session2": .35, "window2": .35, "bm25": .3},
    "personal": {"session1": .25, "window1": .35, "user1": .2, "bm25": .2},
    "rare_personal": {"session2": .25, "window2": .35, "user2": .2, "bm25": .2},
}


def examples(path):
    """Incrementally parse a top-level JSON array; no read of future examples."""
    decoder = json.JSONDecoder()
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        buffer = ""
        started = False
        eof = False
        while True:
            if not buffer.strip() and not eof:
                buffer += stream.read(65536)
                eof = not buffer
            buffer = buffer.lstrip()
            if not started:
                if not buffer.startswith("["):
                    raise ValueError("Dataset is not a JSON array")
                started = True
                buffer = buffer[1:].lstrip()
            if buffer.startswith(","):
                buffer = buffer[1:].lstrip()
            if buffer.startswith("]"):
                return
            try:
                value, end = decoder.raw_decode(buffer)
            except json.JSONDecodeError:
                chunk = stream.read(65536)
                if not chunk:
                    raise
                buffer += chunk
                continue
            buffer = buffer[end:]
            yield value


def external_ids(ranking, mapping, k=20):
    return list(dict.fromkeys(mapping[i] for i in ranking))[:k]


def run_benchmark(mode, run_number, data_file, output_dir):
    require(mode in {"dev", "full"}, "Unknown run mode")
    require(isinstance(run_number, int) and run_number > 0, "Run number must be a positive integer")
    output_dir = outside_artifacts(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    tag = f"{mode}-{run_number}"
    names = [f"{tag}-metrics.json", f"{tag}.jsonl.gz"]
    if mode == "dev":
        names = [f"{tag}-configs.json", f"{tag}-features.jsonl.gz", *names]
    for name in names:
        require_new(output_dir / name)
    # One writer per run, plus no-clobber publication for every completed file.
    lock = output_dir / f".{tag}.lock"
    descriptor = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(descriptor)
    published = []
    try:
        verify_sources()
        verify_dataset(data_file)
        freeze = json.loads((ROOT / "freeze.json").read_text())
        configs = CONFIGS if mode == "dev" else {freeze["candidateName"]: freeze["candidateConfig"]}
        started = time.monotonic()
        count = 0
        with tempfile.TemporaryDirectory(prefix=f".{tag}.", dir=output_dir) as staging:
            stage = Path(staging)
            raw_output = stage / f"{tag}.jsonl.gz"
            metrics_output = stage / f"{tag}-metrics.json"
            with ExitStack() as stack:
                results = stack.enter_context(gzip.open(raw_output, "wt", encoding="utf-8"))
                feature_file = stack.enter_context(gzip.open(stage / f"{tag}-features.jsonl.gz", "wt", encoding="utf-8")) if mode == "dev" else None
                source = examples(data_file)
                if mode == "dev":
                    source = itertools.islice(source, 80)
                for ordinal, example in enumerate(source):
                    ingest_start = time.monotonic()
                    # Frozen retrieval boundary: no IDs, labels, answer, or gold evidence.
                    memory = SessionMemory(example["haystack_sessions"], example["haystack_dates"])
                    try:
                        ingestion_ms = (time.monotonic() - ingest_start) * 1000
                        native_start = time.monotonic()
                        native = memory.native(example["question"])
                        native_ms = (time.monotonic() - native_start) * 1000
                        feature_start = time.monotonic()
                        features = memory.features(example["question"])
                        feature_ms = (time.monotonic() - feature_start) * 1000
                        mapped = example["haystack_session_ids"]
                        relevant = list(dict.fromkeys(example["answer_session_ids"]))
                        corpus_size = len(set(mapped))
                        if corpus_size <= 20:
                            raise ValueError("K must be less than number of sessions")
                        record = {"ordinal": ordinal, "questionId": example["question_id"],
                                  "category": example["question_type"], "relevantIds": relevant,
                                  "corpusSize": corpus_size, "ingestionMs": ingestion_ms,
                                  "nativeMs": native_ms, "featureMs": feature_ms,
                                  "retrievedIds": {"native": external_ids(native, mapped)}}
                        for name, config in configs.items():
                            record["retrievedIds"][name] = external_ids(memory.rank(features, config), mapped)
                        results.write(json.dumps(record, separators=(",", ":")) + "\n")
                        if mode == "dev":
                            feature_file.write(json.dumps({"ordinal": ordinal, "features": features,
                                                           "sessionIds": mapped, "relevantIds": relevant,
                                                           "questionId": example["question_id"],
                                                           "category": example["question_type"]}, separators=(",", ":")) + "\n")
                    finally:
                        memory.close()
                    count += 1
                    if count % 10 == 0:
                        print(json.dumps({"mode": mode, "run": str(run_number), "done": count,
                                          "elapsedSeconds": round(time.monotonic() - started, 2)}), flush=True)
            require(count == (80 if mode == "dev" else 500), f"Unexpected number of questions: {count}")
            subprocess.run(["node", str(ROOT / "score.mjs"), str(raw_output), "--output", str(metrics_output)], check=True)
            if mode == "dev":
                (stage / f"{tag}-configs.json").write_text(json.dumps(configs, indent=2) + "\n")
            # Raw receipt is the last publication: its presence signals successful scoring.
            for name in names:
                with (stage / name).open("rb") as completed:
                    os.fsync(completed.fileno())
                publish_file(stage / name, output_dir / name)
                published.append(output_dir / name)
        print(json.dumps({"complete": tag, "questions": count,
                          "elapsedSeconds": round(time.monotonic() - started, 2)}), flush=True)
    except BaseException:
        for destination in reversed(published):
            destination.unlink(missing_ok=True)
        raise
    finally:
        lock.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("dev", "full"))
    parser.add_argument("--run", default=1, type=int)
    parser.add_argument("--data-file", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    args = parser.parse_args()
    run_benchmark(args.mode, args.run, args.data_file, args.output_dir)


if __name__ == "__main__":
    main()
