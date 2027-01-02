"""Offline controls for complete-input reuse; no model or benchmark queries."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[4]))

import numpy as np
from exact_batch_cache import ExactBatchSemanticModel
from memory_book.semantic import DIMENSIONS, SemanticModel


@dataclass
class Encoding:
    ids: list
    attention_mask: list
    type_ids: list


def enc(values, mask=None, types=None):
    return Encoding(values, mask or [1] * len(values), types or [0] * len(values))


class FakeSession:
    def __init__(self):
        self.calls = 0
        self.providers = ["CPUExecutionProvider"]

    def get_session_options(self):
        return SimpleNamespace(intra_op_num_threads=1, inter_op_num_threads=1,
                               execution_mode="sequential", graph_optimization_level="all",
                               enable_mem_pattern=True, enable_cpu_mem_arena=True)

    def get_providers(self):
        return self.providers

    def run(self, output_names, inputs):
        self.calls += 1
        # Deliberately batch-dependent: changing companion rows or padding
        # changes every row, so unsafe per-document caching would fail.
        count, width = inputs["input_ids"].shape
        seed = sum(int(value.sum()) for value in inputs.values()) + count * width
        values = np.sin(np.arange(DIMENSIONS, dtype=np.float32) + seed / 31)
        return [np.broadcast_to(values, (count, width, DIMENSIONS)).copy()]


def fake_model(*, max_cached_bytes=64 * 1024 * 1024, max_entries=1024):
    model = object.__new__(ExactBatchSemanticModel)
    model.np = np
    model.session = FakeSession()
    model.pad_id = 0
    model.input_names = {"input_ids", "attention_mask", "token_type_ids"}
    model.identity = {"synthetic": True, "dimensions": DIMENSIONS}
    model.fingerprint = "synthetic-model-identity"
    model.runtime = {"numpy": np.__version__, "onnxruntime": "synthetic"}
    model._initialize_cache(max_cached_bytes, max_entries, "synthetic-owner")
    return model


class ExactBatchControls(unittest.TestCase):
    def test_identical_complete_batch_and_copy_protection(self):
        model = fake_model()
        batch = [enc([1, 2]), enc([3])]
        first = model._encode(batch)
        reference = first.tobytes()
        first[:] = 0
        second = model._encode(batch)
        self.assertEqual(second.tobytes(), reference)
        second[:] = 1
        self.assertEqual(model._encode(batch).tobytes(), reference)
        self.assertEqual(model.session.calls, 1)
        self.assertEqual(model.cache_report()["hits"], 2)

    def test_companion_row_and_padding_are_part_of_identity(self):
        model = fake_model()
        a = model._encode([enc([1, 2]), enc([3])])
        b = model._encode([enc([1, 2]), enc([3, 4, 5])])
        self.assertNotEqual(a[0].tobytes(), b[0].tobytes())
        self.assertEqual(model.session.calls, 2)

    def test_mask_and_token_type_are_part_of_identity(self):
        model = fake_model()
        model._encode([enc([1, 2])])
        model._encode([enc([1, 2], mask=[1, 0])])
        model._encode([enc([1, 2], types=[0, 1])])
        self.assertEqual(model.session.calls, 3)

    def test_order_is_not_deduplicated(self):
        model = fake_model()
        model._encode([enc([1]), enc([2])])
        model._encode([enc([2]), enc([1])])
        self.assertEqual(model.session.calls, 2)

    def test_oversize_entries_recompute_without_quality_change(self):
        model = fake_model(max_cached_bytes=1)
        a = model._encode([enc([1, 2])])
        b = model._encode([enc([1, 2])])
        self.assertEqual(a.tobytes(), b.tobytes())
        self.assertEqual(model.session.calls, 2)
        self.assertEqual(model.cache_report()["cached_bytes"], 0)

    def test_lru_entry_limit_and_byte_accounting(self):
        model = fake_model(max_entries=1)
        a = model._encode([enc([1])])
        model._encode([enc([2])])
        b = model._encode([enc([1])])
        self.assertEqual(a.tobytes(), b.tobytes())
        report = model.cache_report()
        self.assertEqual(report["evictions"], 2)
        self.assertEqual(report["cached_entries"], 1)
        self.assertLessEqual(report["peak_cached_bytes"], report["max_cached_bytes"])

    def test_model_runtime_and_provider_changes_rejected(self):
        mutations = [lambda m: setattr(m, "fingerprint", "changed"),
                     lambda m: setattr(m, "pad_id", 8),
                     lambda m: setattr(m, "session", FakeSession()),
                     lambda m: m.runtime.update(onnxruntime="changed"),
                     lambda m: m.session.providers.append("ChangedProvider")]
        for mutate in mutations:
            with self.subTest(mutate=mutate):
                model = fake_model()
                model._encode([enc([1])])
                mutate(model)
                with self.assertRaisesRegex(ValueError, "bound model"):
                    model._encode([enc([1])])

    def test_source_ids_and_offsets_are_rebuilt_per_call(self):
        model = fake_model()
        model._windows = lambda text: [(0, len(text), enc([ord(c) for c in text]))]
        a = model.encode_pages([{"id": "scope-a:0", "content": "same"}])
        b = model.encode_pages([{"id": "scope-b:9", "content": "same"}])
        self.assertEqual(model.session.calls, 1)
        self.assertEqual(a[0][0], "scope-a:0")
        self.assertEqual(b[0][0], "scope-b:9")
        self.assertEqual(a[0][1:], b[0][1:])
        self.assertNotIn(b"scope-a", next(iter(model._cache)))

    def test_duplicate_source_rows_remain_separate(self):
        model = fake_model()
        model._windows = lambda text: [(0, len(text), enc([1, 2]))]
        rows = model.encode_pages([{"id": "0", "content": "a"},
                                   {"id": "1", "content": "a"}])
        self.assertEqual(len(rows), 2)
        self.assertEqual([row[0] for row in rows], ["0", "1"])
        self.assertEqual(model.cache_report()["input_rows"], 2)

    def test_cold_instances_do_not_share_data(self):
        first, second = fake_model(), fake_model()
        first._encode([enc([7])])
        second._encode([enc([7])])
        self.assertEqual(first.session.calls, 1)
        self.assertEqual(second.session.calls, 1)
        self.assertEqual(second.cache_report()["hits"], 0)

    def test_clear_cache_and_empty_arrays(self):
        model = fake_model()
        self.assertEqual(model._encode([]).shape, (0, DIMENSIONS))
        model._encode([enc([1])])
        model.clear_cache()
        self.assertEqual(model.cache_report()["cached_bytes"], 0)
        model._encode([enc([1])])
        self.assertEqual(model.session.calls, 2)

    def test_batch_window_limit_is_unchanged(self):
        model = fake_model()
        with self.assertRaisesRegex(ValueError, "window length"):
            model._encode([enc(list(range(129)))])


if __name__ == "__main__":
    unittest.main()
