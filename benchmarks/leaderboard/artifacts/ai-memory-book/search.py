"""Read only utterances and queries. Evidence IDs live in the caller."""

import json
import sqlite3
import sys
import time

from dialogue import Dialogue
from memory_book import __version__
from memory_book._text_backend import NATIVE


def main():
    if NATIVE is None:
        raise RuntimeError("Build the native AI-Memory-Book extension before running")
    start = time.perf_counter()
    results = []
    for task in json.load(sys.stdin):
        before = time.perf_counter()
        engine = Dialogue(sys.argv[1])
        try:
            for session in task["sessions"]:
                engine.add(session)
            engine.flush()
            index_seconds = time.perf_counter() - before
            rows = []
            for question in task["queries"]:
                a = time.perf_counter()
                positions = engine.search(question, 10)
                rows.append([positions, (time.perf_counter() - a) * 1000])
            results.append(dict(index_seconds=index_seconds, rows=rows))
        finally:
            engine.close()
    json.dump(dict(results=results, seconds=time.perf_counter() - start,
                   sqlite=sqlite3.sqlite_version, python=sys.version.split()[0],
                   memory_book=__version__), sys.stdout)


if __name__ == "__main__":
    main()
