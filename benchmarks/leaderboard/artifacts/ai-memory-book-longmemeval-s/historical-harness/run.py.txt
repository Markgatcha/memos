"""Development first80; explicit frozen-config gate before accessing all500."""
import argparse
import gzip
import hashlib
import itertools
import json
import os
from pathlib import Path
import subprocess
import time

from session_retrieval import SessionMemory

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


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def external_ids(ranking, mapping, k=20):
    return list(dict.fromkeys(mapping[i] for i in ranking))[:k]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("dev", "full"))
    parser.add_argument("--run", default="1")
    args = parser.parse_args()
    configs = CONFIGS
    if args.mode == "full":
        freeze = json.loads((ROOT / "freeze.json").read_text())
        for name, expected in freeze["codeSha256"].items():
            if sha(ROOT / name) != expected:
                raise RuntimeError("Frozen code changed: " + name)
        configs = {freeze["candidateName"]: freeze["candidateConfig"]}
    if args.mode == "dev":
        (ROOT / "dev-configs.json").write_text(json.dumps(configs, indent=2) + "\n")
    tag = f"{args.mode}-{args.run}"
    output = ROOT / f"{tag}.jsonl.gz"
    features_output = ROOT / f"{tag}-features.jsonl.gz"
    started = time.monotonic()
    count = 0
    with gzip.open(output, "wt", encoding="utf-8") as results, gzip.open(features_output, "wt", encoding="utf-8") as feature_file:
        source = examples(ROOT / "longmemeval_s.json.gz")
        if args.mode == "dev":
            source = itertools.islice(source, 80)
        for ordinal, example in enumerate(source):
            ingest_start = time.monotonic()
            # Retrieval boundary excludes IDs, question type, answer and gold IDs.
            memory = SessionMemory(example["haystack_sessions"], example["haystack_dates"])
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
            # Dev features enable numerical config selection without new data access.
            if args.mode == "dev":
                feature_file.write(json.dumps({"ordinal": ordinal, "features": features,
                                               "sessionIds": mapped, "relevantIds": relevant,
                                               "questionId": example["question_id"],
                                               "category": example["question_type"]}, separators=(",", ":")) + "\n")
            memory.close()
            count += 1
            if count % 10 == 0:
                print(json.dumps({"mode": args.mode, "run": args.run, "done": count,
                                  "elapsedSeconds": round(time.monotonic() - started, 2)}), flush=True)
    if count != (80 if args.mode == "dev" else 500):
        raise ValueError(f"Unexpected number of questions: {count}")
    subprocess.run(["node", str(ROOT / "score.mjs"), str(output)], check=True)
    print(json.dumps({"complete": tag, "questions": count,
                      "elapsedSeconds": round(time.monotonic() - started, 2)}), flush=True)


if __name__ == "__main__":
    main()
