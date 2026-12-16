"""Synthetic semantic-work omission controls, without real model inference."""
from __future__ import annotations

from dataclasses import replace
import hashlib
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[4]))

import numpy as np
from benchmarks.dialogue_multihop import HybridDialogue, HybridSelection, select_hybrid
from covered_lexical import CoveredLexicalDialogue


SELECTION = HybridSelection(dense_candidates=40, context_mix=.75,
                            fusion_weight=0, protected=5, neighbor_penalty=0)


class SyntheticReranker:
    def __init__(self):
        self.calls = []

    def predict(self, query, passages):
        self.calls.append((query, tuple(passages)))
        # The entire original call affects the synthetic logits, so changing
        # a protected baseline batch would be detected by the comparison.
        batch = sum(map(len, passages))
        return [int(hashlib.sha256((query + text).encode()).hexdigest()[:6], 16) / 1e6
                + batch / 1000 for text in passages]


class SyntheticEmbedding:
    np = np

    def __init__(self):
        self.page_calls = []
        self.query_calls = []

    def encode_pages(self, pages):
        self.page_calls.append(tuple((page["id"], page["content"]) for page in pages))
        vector = np.zeros(384, dtype="<f4")
        vector[0] = 1
        return [(page["id"], 0, 0, len(page["content"]), vector.tobytes()) for page in pages]

    def encode_query(self, query):
        self.query_calls.append(query)
        vector = np.zeros((1, 384), dtype="<f4")
        vector[0, 0] = 1
        return vector


def source(count=12):
    return [[("Person", f"topic example {index}") for index in range(count)]]


def prepare(kind, sessions, selection=SELECTION):
    reranker, embedding = SyntheticReranker(), SyntheticEmbedding()
    engine = kind(reranker, embedding, selection)
    for session in sessions:
        if session:
            engine.add(session)
    engine.flush()
    return engine, reranker, embedding


class CoverageControls(unittest.TestCase):
    def compare(self, sessions, query="topic", limit=10, selection=SELECTION):
        original, original_ranker, original_embedding = prepare(HybridDialogue, sessions, selection)
        candidate, candidate_ranker, candidate_embedding = prepare(CoveredLexicalDialogue, sessions, selection)
        try:
            a = original.search(query, limit)
            b = candidate.search(query, limit)
            self.assertEqual(a, b)
            self.assertEqual(original_ranker.calls, candidate_ranker.calls)
            self.assertEqual(set(original.raw), set(candidate.raw))
            self.assertEqual(len(original.keys), len(candidate.keys))
            return candidate.last_decision, candidate_embedding, candidate._vector_keys
        finally:
            original.close()
            candidate.close()

    def test_complete_coverage_omits_only_semantic_work(self):
        decision, model, keys = self.compare(source())
        self.assertTrue(decision["shortcut"])
        self.assertEqual(model.page_calls, [])
        self.assertEqual(model.query_calls, [])
        self.assertEqual(keys, [])
        self.assertEqual(decision["semanticSources"], 0)

    def test_full_own_context_logits_and_order_match(self):
        original, ra, ea = prepare(HybridDialogue, source())
        candidate, rb, eb = prepare(CoveredLexicalDialogue, source())
        try:
            a = original.hybrid_features("topic")
            b = candidate.hybrid_features("topic")
            for key in ("positions", "lexical", "own", "context", "lexical_ranks", "baseline_count"):
                self.assertEqual(a[key], b[key])
            self.assertEqual(select_hybrid("topic", **a, selection=SELECTION),
                             select_hybrid("topic", **b, selection=SELECTION))
            self.assertTrue(all(value is None for value in b["dense_ranks"]))
            self.assertEqual(ra.calls, rb.calls)
        finally:
            original.close()
            candidate.close()

    def test_nonzero_fusion_falls_back(self):
        decision, model, keys = self.compare(source(), selection=replace(SELECTION, fusion_weight=1))
        self.assertFalse(decision["shortcut"])
        self.assertEqual(decision["reason"], "dense-fusion-is-not-zero")
        self.assertEqual(len(model.page_calls), 1)
        self.assertEqual(len(set(keys)), 12)

    def test_one_missing_source_forces_fallback(self):
        sessions = source()
        sessions.append([("Other", "unrelated private sentence")])
        decision, model, keys = self.compare(sessions)
        self.assertFalse(decision["shortcut"])
        self.assertEqual(decision["reason"], "lexical-candidates-do-not-cover-all-sources")
        self.assertEqual(len(set(keys)), 13)

    def test_more_than_forty_sources_falls_back(self):
        decision, model, keys = self.compare(source(42))
        self.assertFalse(decision["shortcut"])
        self.assertEqual(decision["reason"], "more-than-forty-original-sources")
        self.assertEqual(len(set(keys)), 42)

    def test_small_cap_falls_back_without_changing_budget(self):
        decision, model, keys = self.compare(source(), limit=5)
        self.assertFalse(decision["shortcut"])
        self.assertEqual(decision["reason"], "request-limit-is-not-ten")
        self.assertEqual(len(model.page_calls), 1)

    def test_zero_cap_falls_back_and_returns_empty(self):
        decision, model, keys = self.compare(source(), limit=0)
        self.assertFalse(decision["shortcut"])
        self.assertEqual(len(model.page_calls), 1)
        self.assertEqual(model.query_calls, [])

    def test_empty_source_never_claims_coverage_shortcut(self):
        decision, model, keys = self.compare([], limit=0)
        self.assertFalse(decision["shortcut"])
        self.assertEqual(keys, [])

    def test_duplicate_messages_keep_distinct_coordinates(self):
        decision, model, keys = self.compare([[('Person', 'topic same')] * 12])
        self.assertTrue(decision["shortcut"])
        self.assertEqual(decision["originalSources"], 12)

    def test_new_session_invalidates_previous_decision(self):
        candidate, ranker, model = prepare(CoveredLexicalDialogue, source())
        try:
            candidate.search("topic", 10)
            self.assertTrue(candidate.last_decision["shortcut"])
            candidate.add([("Other", "unrelated message")])
            self.assertIsNone(candidate.last_decision)
            candidate.search("topic", 10)
            self.assertFalse(candidate.last_decision["shortcut"])
            self.assertEqual(candidate.last_decision["semanticSources"], 13)
        finally:
            candidate.close()

    def test_existing_semantic_state_is_not_misreported_as_uncomputed(self):
        candidate, ranker, model = prepare(CoveredLexicalDialogue, source())
        try:
            candidate.search("topic", 5)
            self.assertEqual(len(model.page_calls), 1)
            candidate.search("topic", 10)
            self.assertTrue(candidate.last_decision["shortcut"])
            self.assertTrue(candidate.last_decision["semanticIndexBuilt"])
            self.assertEqual(candidate.last_decision["semanticSources"], 12)
            self.assertEqual(len(model.page_calls), 1)
        finally:
            candidate.close()


if __name__ == "__main__":
    unittest.main()
