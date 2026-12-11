"""Skip unused semantic work only when original lexical coverage is complete."""
from __future__ import annotations

from benchmarks.dialogue_multihop import HybridDialogue, select_hybrid
from benchmarks.dialogue_retrieval import Dialogue as LexicalDialogue


class CoveredLexicalDialogue(HybridDialogue):
    """Lazy semantic index with an exact source-coverage shortcut.

    No source is omitted from the native store. The shortcut requires all raw
    coordinates to be in the original forty lexical candidates, zero dense
    fusion weight and the ordinary ten-result request. Other requests execute
    the original hybrid's semantic and ranking path. The original two baseline
    reranker batches are unchanged; no data or ranking cache is introduced.
    """

    def __init__(self, reranker, embedding_model, selection):
        super().__init__(reranker, embedding_model, selection)
        self.last_decision = None

    def add(self, utterances):
        super().add(utterances)
        self.last_decision = None

    def flush(self):
        """Index every native source; defer only derived semantic vectors."""
        LexicalDialogue.flush(self)

    def _ensure_semantic_index(self):
        if self._vectors is None:
            # Directly invoke the unchanged original method: same raw order,
            # tokenizer windows, 32-window batches and vector-coordinate map.
            HybridDialogue.flush(self)

    def dense_scores(self, question):
        self._ensure_semantic_index()
        return super().dense_scores(question)

    def shortcut_eligibility(self, question, limit):
        """Use only source coordinates, original lexical candidates and config."""
        if limit != 10:
            return False, "request-limit-is-not-ten", [], {}
        if not self.raw:
            return False, "empty-original-source", [], {}
        selection = self.hybrid_selection
        if selection is None or selection.fusion_weight != 0:
            return False, "dense-fusion-is-not-zero", [], {}
        if len(self.raw) > 40:
            return False, "more-than-forty-original-sources", [], {}
        baseline, lexical = self.candidates(question, 40)
        sources = set(self.raw)
        if len(baseline) != len(sources) or set(baseline) != sources:
            return False, "lexical-candidates-do-not-cover-all-sources", baseline, lexical
        if sources != set(self.turns) or sources != set(self.keys.values()):
            raise ValueError("Complete lexical coverage differs from original stored sources")
        return True, "all-original-sources-in-lexical-candidates-and-zero-dense-fusion", baseline, lexical

    def hybrid_features(self, question, *, limit=10):
        eligible, reason, baseline, lexical = self.shortcut_eligibility(question, limit)
        if not eligible:
            self._ensure_semantic_index()
            features = super().hybrid_features(question)
            self.last_decision = {"shortcut": False, "reason": reason,
                                  "originalSources": len(self.raw),
                                  "lexicalCandidates": features["baseline_count"],
                                  "semanticSources": len(set(self._vector_keys)),
                                  "semanticIndexBuilt": True}
            return features

        def line(key):
            speaker, text = self.raw[key]
            return f"{speaker}: {text}"

        own = [line(key) for key in baseline]
        context = ["\n".join(line((session, position))
                             for position in range(turn - 1, turn + 2)
                             if (session, position) in self.raw)
                   for session, turn in baseline]
        own_logits = self.reranker.predict(question, own)
        context_logits = self.reranker.predict(question, context)
        lexical_order = sorted(lexical, key=lambda key: (-lexical[key], key))
        lexical_rank = {key: index + 1 for index, key in enumerate(lexical_order)}
        self.last_decision = {"shortcut": True, "reason": reason,
                              "originalSources": len(self.raw),
                              "lexicalCandidates": len(baseline),
                              "semanticSources": len(set(self._vector_keys)),
                              "semanticIndexBuilt": self._vectors is not None}
        return {"positions": baseline, "lexical": [lexical[key] for key in baseline],
                "own": own_logits, "context": context_logits,
                "lexical_ranks": [lexical_rank.get(key) for key in baseline],
                "dense_ranks": [None] * len(baseline), "baseline_count": len(baseline)}

    def search(self, question, limit):
        if limit <= 0 or not self.turns:
            # Preserve the original eager index behavior for small/empty cap
            # controls; these cases are explicitly outside the shortcut.
            self._ensure_semantic_index()
            self.last_decision = {"shortcut": False, "reason": "empty-or-zero-limit-fallback",
                                  "originalSources": len(self.raw), "lexicalCandidates": 0,
                                  "semanticSources": len(set(self._vector_keys)),
                                  "semanticIndexBuilt": True}
            return []
        return select_hybrid(question, **self.hybrid_features(question, limit=limit),
                             selection=self.hybrid_selection, limit=limit)
