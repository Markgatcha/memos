"""Compare two compiled smoke_bench test programs using only synthetic stores.

Run from apps/desktop-gpui with Python 3.10+.
    python -I scripts/compare_reads.py before.exe after.exe --pairs 7
Add --json to retain every measurement in one machine-readable document.
"""

import argparse
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from statistics import median


def parse(output: str) -> dict[str, float]:
    results = {}
    for group, fields in re.findall(r"BENCH_(\w+): ([^\r\n]+)", output):
        values = dict(re.findall(r"(\w+)=(-?\d+(?:\.\d+)?)", fields))
        # Include the fixture size or cursor depth in repeated metric names.
        for key in ("rows", "depth"):
            if key in values:
                group += "_" + values[key]
        for key, value in values.items():
            if key.endswith(("_us", "_ms", "_mb")) and float(value) >= 0:
                results[f"{group}.{key}"] = float(value)
    if not {"10K.search_p95_ms", "50K.first_list_page_ms"} <= results.keys():
        raise ValueError("Expected a release smoke_bench executable with both fixtures")
    return results


def run(exe: Path, home: str) -> dict[str, float]:
    env = dict(os.environ, MEMOS_DESKTOP_HOME=home)
    env.pop("MEMOS_BENCH_EXPORT_DIR", None)
    proc = subprocess.run(
        [str(exe), "--nocapture", "--test-threads=1"],
        env=env,
        text=True,
        encoding="utf-8",
        errors="replace",
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        timeout=180,
    )
    if proc.returncode:
        raise SystemExit(f"Benchmark failed ({proc.returncode})\n{proc.stdout}")
    return parse(proc.stdout)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--pairs", type=int, default=7)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    if args.pairs < 1:
        parser.error("--pairs must be positive")
    paths = {"before": args.before.resolve(strict=True), "after": args.after.resolve(strict=True)}
    samples = {name: [] for name in paths}
    with tempfile.TemporaryDirectory(prefix="memos-reads-") as home:
        # Warm each program once. Alternate AB and BA to balance run order.
        for exe in paths.values():
            run(exe, home)
        for i in range(args.pairs):
            for name in reversed(paths) if i % 2 else paths:
                samples[name].append(run(paths[name], home))

    common = set.intersection(*(set(row) for series in samples.values() for row in series))
    summary = {}
    for key in sorted(common):
        old, new = (median(row[key] for row in series) for series in samples.values())
        change = round(100 * (new / old - 1), 1) if old else None
        summary[key] = dict(before=old, after=new, change_percent=change)
    if args.json:
        print(json.dumps(dict(medians=summary, samples=samples), indent=2))
        return
    print(f"{'Metric':<42}{'Before':>11}{'After':>11}{'Change':>11}")
    for key, row in summary.items():
        delta = row["change_percent"]
        change = "n/a" if delta is None else f"{delta:+.1f}%"
        print(f"{key:<42}{row['before']:>11.2f}{row['after']:>11.2f}{change:>11}")


if __name__ == "__main__":
    main()
