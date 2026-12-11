"""Replay-summary CLI regression tests; stdlib and Node 24, no inference.

Copy the three historical receipts to private scratch directories, invoke the
real CLI through normal and symlinked paths, and compare the complete summary
against the unchanged reference. The artifact tree remains read-only.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parent
WORK = None


def run(*args):
    return subprocess.run(args, capture_output=True, text=True, check=False)


class SummaryCliTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="lme-summary-cli-", dir=WORK)
        self.work = Path(self.temp.name)
        self.alias = self.work / "symlinked checkout"
        self.alias.symlink_to(ROOT, target_is_directory=True)

    def tearDown(self):
        self.temp.cleanup()

    def summarize(self, script, name, *node_flags):
        destination = self.work / name
        destination.mkdir()
        receipts = []
        for number in (1, 2, 3):
            receipt = destination / f"full-{number}.jsonl.gz"
            shutil.copyfile(ROOT / receipt.name, receipt)
            receipts.append(str(receipt))
        output = destination / "measurement.json"
        result = run("node", *node_flags, str(script), "--output", str(output), *receipts)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(output.is_file(), "CLI exited without producing the requested summary")
        verification = run(sys.executable, str(ROOT / "check_replay.py"),
                           str(ROOT / "measurement.json"), str(output))
        self.assertEqual(verification.returncode, 0, verification.stderr)
        self.assertTrue(json.loads(verification.stdout)["replayVerified"])
        return json.loads(output.read_text())

    def test_symlinked_checkout_matches_direct_cli(self):
        direct = self.summarize(ROOT / "summarize.mjs", "direct")
        aliased = self.summarize(self.alias / "summarize.mjs", "symlink")
        self.assertEqual(direct, aliased)

    def test_symlinked_checkout_with_preserved_main_path(self):
        self.summarize(self.alias / "summarize.mjs", "preserve", "--preserve-symlinks-main")

    def test_symlinked_cli_reports_invalid_arguments(self):
        result = run("node", str(self.alias / "summarize.mjs"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Usage:", result.stderr)

    def test_import_does_not_run_cli(self):
        result = run("node", "--input-type=module", "-e",
                     f"const m = await import({json.dumps((self.alias / 'summarize.mjs').as_uri())}); "
                     "if (typeof m.aggregate !== 'function') throw new Error('missing aggregate export');")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")


def snapshot():
    return {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in ROOT.rglob("*") if p.is_file()}


def main():
    global WORK
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-dir", required=True, type=Path)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    WORK = args.work_dir.resolve()
    if WORK.is_relative_to(ROOT):
        parser.error("Scratch directory must be outside the reference artifacts")
    WORK.mkdir(parents=True, exist_ok=True)
    before = snapshot()
    result = unittest.TextTestRunner(verbosity=2).run(
        unittest.defaultTestLoader.loadTestsFromTestCase(SummaryCliTests))
    unchanged = before == snapshot()
    if not unchanged:
        raise RuntimeError("Regression tests changed reference artifact bytes")
    if args.report:
        report = args.report.resolve()
        if report.is_relative_to(ROOT):
            parser.error("Report must be outside the reference artifacts")
        with report.open("x") as target:
            json.dump({"testsRun": result.testsRun, "failures": len(result.failures),
                       "errors": len(result.errors), "passed": result.wasSuccessful(),
                       "referenceArtifactsUnchanged": unchanged,
                       "python": sys.version, "node": run("node", "--version").stdout.strip(),
                       "scope": "CLI path handling and unchanged rescoring of three historical 500-question receipts; no fresh retrieval or model inference."},
                      target, indent=2)
            target.write("\n")
    if not result.wasSuccessful():
        raise SystemExit(1)


if __name__ == "__main__":
    main()
