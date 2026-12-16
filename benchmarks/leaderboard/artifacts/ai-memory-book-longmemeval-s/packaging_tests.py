"""Small packaging regression tests; no dataset download or retrieval retuning.

Run with the pinned native Python environment. Original receipts are only read
for rescoring equivalence; synthetic fixtures exercise transactional failure.
"""
import sys
sys.dont_write_bytecode = True
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch

from artifact_io import ROOT, load_json, require, sha256
import download
import run as runner
import verify


def command(*args, ok=True, env=None):
    result = subprocess.run(args, text=True, capture_output=True, env=env)
    require((result.returncode == 0) == ok,
            f"Unexpected exit {result.returncode}: {args}\n{result.stdout}\n{result.stderr}")
    return result


class FakeMemory:
    closed = 0

    def __init__(self, sessions, dates):
        require(sessions == [[{"role":"user","content":"synthetic source"}]], "Unexpected engine inputs")
        require(dates == ["2026-01-01"], "Unexpected engine dates")

    def native(self, question):
        require(question == "synthetic question", "Unexpected question input")
        return list(range(21))

    def features(self, question):
        return {"session1":[1] * 21}

    def rank(self, features, config):
        return list(range(21))

    def close(self):
        FakeMemory.closed += 1


def example(index):
    return {"haystack_sessions":[[{"role":"user","content":"synthetic source"}]],
            "haystack_dates":["2026-01-01"], "haystack_session_ids":[f"s{i}" for i in range(21)],
            "question":"synthetic question", "question_id":f"synthetic-{index}" + ("_abs" if index < 30 else ""),
            "question_type":"synthetic", "answer_session_ids":["s0"], "answer":"excluded gold answer"}


class PackagingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="lme-packaging-", dir=TEST_WORK)
        self.work = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_run_prior_receipt_is_untouched(self):
        output = self.work / "prior"
        output.mkdir()
        original = output / "full-1.jsonl.gz"
        original.write_bytes(b"prior receipt")
        with self.assertRaises(FileExistsError):
            runner.run_benchmark("full", 1, self.work / "unused.gz", output)
        self.assertEqual(original.read_bytes(), b"prior receipt")
        self.assertEqual(sorted(p.name for p in output.iterdir()), ["full-1.jsonl.gz"])

    def test_short_run_failure_publishes_no_receipts_and_closes_memory(self):
        output = self.work / "short"
        FakeMemory.closed = 0
        with patch.object(runner,"verify_sources"), patch.object(runner,"verify_dataset"), \
             patch.object(runner,"examples",return_value=iter([example(0)])), patch.object(runner,"SessionMemory",FakeMemory):
            with self.assertRaisesRegex(RuntimeError,"Unexpected number"):
                runner.run_benchmark("full",1,self.work / "synthetic.gz",output)
        self.assertEqual(FakeMemory.closed,1)
        self.assertEqual(list(output.iterdir()),[])

    def test_score_failure_publishes_nothing(self):
        output = self.work / "scoring-failure"
        with patch.object(runner,"verify_sources"), patch.object(runner,"verify_dataset"), \
             patch.object(runner,"examples",side_effect=lambda _:iter(example(i) for i in range(500))), \
             patch.object(runner,"SessionMemory",FakeMemory), patch.object(runner.subprocess,"run",side_effect=RuntimeError("synthetic scorer failure")), \
             patch("builtins.print"):
            with self.assertRaisesRegex(RuntimeError,"synthetic scorer failure"):
                runner.run_benchmark("full",1,self.work / "synthetic.gz",output)
        self.assertEqual(list(output.iterdir()),[])

    def test_complete_synthetic_transaction_and_no_overwrite(self):
        output = self.work / "success"
        with patch.object(runner,"verify_sources"), patch.object(runner,"verify_dataset"), \
             patch.object(runner,"examples",side_effect=lambda _:iter(example(i) for i in range(500))), \
             patch.object(runner,"SessionMemory",FakeMemory), patch("builtins.print"):
            runner.run_benchmark("full",1,self.work / "synthetic.gz",output)
        self.assertEqual(sorted(p.name for p in output.iterdir()),["full-1-metrics.json","full-1.jsonl.gz"])
        with gzip.open(output / "full-1.jsonl.gz","rt") as source:
            rows = [json.loads(line) for line in source]
        self.assertEqual(len(rows),500)
        self.assertEqual(rows[0]["retrievedIds"]["native"],[f"s{i}" for i in range(20)])
        self.assertEqual(load_json(output / "full-1-metrics.json")["reports"]["native"]["hitRate"],1)
        before = {p.name:sha256(p) for p in output.iterdir()}
        with self.assertRaises(FileExistsError):
            runner.run_benchmark("full",1,self.work / "synthetic.gz",output)
        self.assertEqual({p.name:sha256(p) for p in output.iterdir()},before)

    def test_download_failure_cleans_private_temporary_file(self):
        payload = b"synthetic original bytes"
        digest = hashlib.sha256(payload).hexdigest()
        class Interrupted(io.BytesIO):
            def read(self, size=-1):
                if self.tell():
                    raise OSError("synthetic network interruption")
                return super().read(3)
        directory = self.work / "failure"
        with patch.object(download.urllib.request,"urlopen",return_value=Interrupted(payload)):
            with self.assertRaisesRegex(OSError,"synthetic network interruption"):
                download.download_cached(directory,url="https://example.invalid/fake",expected_sha=digest,expected_size=len(payload))
        self.assertEqual(list(directory.iterdir()),[])
        with patch.object(download.urllib.request,"urlopen",return_value=io.BytesIO(payload)):
            with self.assertRaisesRegex(RuntimeError,"differs from pin"):
                download.download_cached(directory,url="https://example.invalid/fake",expected_sha="0" * 64,expected_size=len(payload))
        self.assertEqual(list(directory.iterdir()),[])

    def test_concurrent_download_publishes_one_valid_cache(self):
        payload = b"synthetic original bytes"
        digest = hashlib.sha256(payload).hexdigest()
        barrier = threading.Barrier(2)
        def request(*_args,**_kwargs):
            barrier.wait(timeout=10)
            return io.BytesIO(payload)
        directory = self.work / "concurrent"
        def fetch():
            return download.download_cached(directory,url="https://example.invalid/fake",expected_sha=digest,expected_size=len(payload))
        with patch.object(download.urllib.request,"urlopen",side_effect=request):
            with ThreadPoolExecutor(max_workers=2) as pool:
                a,b = list(pool.map(lambda _:fetch(), range(2)))
        self.assertEqual(a,b)
        self.assertEqual(sorted(p.name for p in directory.iterdir()),["dataset.json","longmemeval_s.json.gz"])
        download.verify_dataset(a[0],digest,len(payload))

    def test_invalid_existing_cache_is_never_replaced(self):
        directory = self.work / "cache"
        directory.mkdir()
        target = directory / "longmemeval_s.json.gz"
        target.write_bytes(gzip.compress(b"wrong"))
        before = sha256(target)
        with self.assertRaises(RuntimeError):
            download.download_cached(directory,expected_sha="0" * 64,expected_size=5)
        self.assertEqual(sha256(target),before)
        self.assertEqual([p.name for p in directory.iterdir()],["longmemeval_s.json.gz"])

    def test_historical_receipts_rescore_and_summarize_identically(self):
        for number in (1,2,3):
            name = f"full-{number}.jsonl.gz"
            shutil.copyfile(ROOT/name,self.work/name)
            destination = self.work / f"full-{number}-metrics.json"
            command("node",str(ROOT/"score.mjs"),str(self.work/name),"--output",str(destination))
            self.assertEqual(load_json(destination),load_json(ROOT/destination.name))
        (self.work / "full-4.jsonl.gz").write_bytes(b"unrequested stale invalid receipt")
        summary = self.work / "measurement.json"
        command("node",str(ROOT/"summarize.mjs"),"--output",str(summary),*[str(self.work/f"full-{i}.jsonl.gz") for i in (1,2,3)])
        result = command(sys.executable,str(ROOT/"check_replay.py"),str(ROOT/"measurement.json"),str(summary))
        self.assertTrue(json.loads(result.stdout)["replayVerified"])
        optimized = dict(os.environ,PYTHONOPTIMIZE="2",PYTHONDONTWRITEBYTECODE="1")
        command(sys.executable,str(ROOT/"check_replay.py"),str(ROOT/"measurement.json"),str(summary),env=optimized)
        actual = load_json(summary)
        actual["runs"][0]["methods"]["native"]["full"]["hitRate"] = 0
        summary.write_text(json.dumps(actual))
        failed = command(sys.executable,str(ROOT/"check_replay.py"),str(ROOT/"measurement.json"),str(summary),env=optimized,ok=False)
        self.assertIn("Metric/ranking drift",failed.stderr)

    def test_portable_source_and_freeze_verification(self):
        receipt = verify.verify_sources()
        self.assertEqual(receipt["verifiedPortableCoreSourceFiles"],32)
        for name,expected in load_json(ROOT/"packaging-provenance.json")["historicalResultsSha256"].items():
            self.assertEqual(sha256(ROOT/name),expected)


def main():
    global TEST_WORK
    parser = argparse.ArgumentParser()
    parser.add_argument("--work-dir",required=True,type=Path)
    parser.add_argument("--report",type=Path)
    args = parser.parse_args()
    TEST_WORK = args.work_dir.resolve()
    require(not TEST_WORK.is_relative_to(ROOT),"Test scratch must be outside artifacts")
    TEST_WORK.mkdir(parents=True,exist_ok=True)
    before = {str(p.relative_to(ROOT)):sha256(p) for p in ROOT.rglob("*") if p.is_file()}
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(PackagingTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    after = {str(p.relative_to(ROOT)):sha256(p) for p in ROOT.rglob("*") if p.is_file()}
    require(before == after,"Tests changed reference artifact bytes or created files")
    if args.report:
        from artifact_io import write_json
        write_json(args.report,{"testsRun":result.testsRun,"failures":len(result.failures),"errors":len(result.errors),
                               "passed":result.wasSuccessful(),"referenceArtifactsUnchanged":before == after,
                               "python":sys.version,"node":command("node","--version").stdout.strip(),
                               "originalFreezeSha256":sha256(ROOT/"freeze.json"),
                               "packagingProvenanceSha256":sha256(ROOT/"packaging-provenance.json"),
                               "testScope":"Synthetic transactional/cache failure fixtures, installed source verification, and deterministic rescoring of three historical receipt files. No new retrieval dataset tuning or benchmark inference."})
    if not result.wasSuccessful():
        raise SystemExit(1)


if __name__ == "__main__":
    main()
