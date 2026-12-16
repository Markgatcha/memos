"""Narrow continuation receipt guards; no source queries or model inference."""
from pathlib import Path
import hashlib
import json
import tempfile
import unittest
from full_worker import verify_continuation

class ContinuationEvidence(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.root = Path(self.temp.name)
        self.first = self.root / "trial-1"
        self.first.mkdir()
        (self.first / "retrieval.jsonl").write_bytes(b"original complete trial placeholder\n")
        self.freeze = "f" * 64
        self.commit = "a" * 40
        self.raw = hashlib.sha256((self.first / "retrieval.jsonl").read_bytes()).hexdigest()
        self.gate = {"freezeSha256": self.freeze, "hybridImprovementGate": True,
                     "sourceCommit": self.commit, "rawSha256": self.raw}
        self.complete = {"freezeSha256": self.freeze, "sourceCommit": self.commit,
                         "rawSha256": self.raw, "inputQuestions": 525}
    def tearDown(self):
        self.temp.cleanup()
    def run_guard(self):
        (self.first / "audit.json").write_text(json.dumps(self.gate))
        (self.first / "completion.json").write_text(json.dumps(self.complete))
        verify_continuation(self.root / "trial-2", 2, self.freeze, self.commit)
    def test_bound_pass(self):
        self.run_guard()
    def test_no_improvement_rejected(self):
        self.gate["hybridImprovementGate"] = False
        with self.assertRaises(ValueError): self.run_guard()
    def test_stale_freeze_rejected(self):
        self.gate["freezeSha256"] = "0" * 64
        with self.assertRaises(ValueError): self.run_guard()
    def test_unrelated_published_source_rejected(self):
        self.complete["sourceCommit"] = "b" * 40
        with self.assertRaises(ValueError): self.run_guard()
    def test_modified_raw_rejected(self):
        (self.first / "retrieval.jsonl").write_bytes(b"changed\n")
        with self.assertRaises(ValueError): self.run_guard()
    def test_partial_previous_trial_rejected(self):
        self.complete["inputQuestions"] = 524
        with self.assertRaises(ValueError): self.run_guard()

if __name__ == "__main__": unittest.main()
