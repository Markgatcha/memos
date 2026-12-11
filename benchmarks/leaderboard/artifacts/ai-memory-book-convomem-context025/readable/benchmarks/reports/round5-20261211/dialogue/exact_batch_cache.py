"""Bounded reuse of identical semantic model input batches, never retrieval state.

This optional experiment retains SemanticModel's original 32-window batching,
padding, normalization, source coordinates and full source coverage. It caches
only the normalized vectors of complete, exactly equal input tensors. Each
instance owns its cache; callers must create a fresh instance for a new tenant
or a fresh benchmark trial. Source stores and vector-to-source mappings remain
the responsibility of each isolated HybridDialogue instance.
"""
from __future__ import annotations

from collections import OrderedDict
import json
from time import perf_counter_ns

from memory_book.semantic import DIMENSIONS, MAX_TOKENS, SemanticModel


def _json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


class ExactBatchSemanticModel(SemanticModel):
    """The original model with an explicit process-local, byte-bounded LRU.

    The byte budget accounts for full tensor keys and normalized vector bytes.
    Python container overhead is separate and bounded by ``max_entries``.
    Returned arrays never alias cached bytes. No question, ranking, source ID,
    gold annotation or source-coordinate map is cached.
    """

    def __init__(self, directory, *, max_cached_bytes=64 * 1024 * 1024,
                 max_entries=1024, namespace="single-owner-run"):
        super().__init__(directory)
        self._initialize_cache(max_cached_bytes, max_entries, namespace)

    def _initialize_cache(self, max_cached_bytes, max_entries, namespace):
        if type(max_cached_bytes) is not int or max_cached_bytes < 0:
            raise ValueError("max_cached_bytes must be a nonnegative integer")
        if type(max_entries) is not int or max_entries < 1:
            raise ValueError("max_entries must be a positive integer")
        if not isinstance(namespace, str) or not namespace:
            raise ValueError("An explicit nonempty owner/run namespace is required")
        options = self.session.get_session_options()
        settings = {name: str(getattr(options, name)) for name in (
            "intra_op_num_threads", "inter_op_num_threads", "execution_mode",
            "graph_optimization_level", "enable_mem_pattern", "enable_cpu_mem_arena")}
        self._bound_session = self.session
        self._bound_numpy = self.np
        self._bound_fingerprint = self.fingerprint
        self._bound_runtime = _json(self.runtime)
        self._bound_inputs = frozenset(self.input_names)
        self._bound_pad_id = self.pad_id
        self._bound_providers = tuple(self.session.get_providers())
        context = {
            "version": 1,
            "namespace": namespace,
            "model_fingerprint": self.fingerprint,
            "model_identity": self.identity,
            "runtime": self.runtime,
            "providers": self._bound_providers,
            "session_settings": settings,
            "output_names": None,
            "run_options": None,
            "selected_model_output": 0,
            "normalized_result": "unchanged SemanticModel._encode float32 L2 vectors",
        }
        self._context_bytes = _json(context).encode("utf-8")
        self.max_cached_bytes = max_cached_bytes
        self.max_entries = max_entries
        self._cache = OrderedDict()
        self._cache_bytes = 0
        self._stats = {
            "requests": 0, "hits": 0, "misses": 0, "empty_requests": 0,
            "evictions": 0, "oversize_results": 0, "input_rows": 0,
            "avoided_input_rows": 0, "requested_input_tensor_bytes": 0,
            "avoided_input_tensor_bytes": 0, "normalized_result_bytes": 0,
            "avoided_normalized_result_bytes": 0,
            "peak_cached_bytes": 0, "peak_entries": 0,
            "key_and_lookup_ns": 0,
        }

    def _validate_binding(self):
        if (self.session is not self._bound_session or self.np is not self._bound_numpy
                or self.fingerprint != self._bound_fingerprint
                or _json(self.runtime) != self._bound_runtime
                or frozenset(self.input_names) != self._bound_inputs
                or self.pad_id != self._bound_pad_id
                or tuple(self.session.get_providers()) != self._bound_providers):
            raise ValueError("The cache's bound model or numerical runtime changed")

    def _input_key(self, encodings):
        """Form the exact tensors fed by the unchanged original implementation."""
        np = self.np
        size = max(len(item.ids) for item in encodings)
        if size > MAX_TOKENS:
            raise ValueError("Semantic tokenizer exceeded its registered window length")
        ids = np.full((len(encodings), size), self.pad_id, dtype=np.int64)
        mask = np.zeros_like(ids)
        types = np.zeros_like(ids)
        for index, encoding in enumerate(encodings):
            length = len(encoding.ids)
            ids[index, :length] = encoding.ids
            mask[index, :length] = encoding.attention_mask
            types[index, :length] = encoding.type_ids
        values = {"input_ids": ids, "attention_mask": mask, "token_type_ids": types}
        names = sorted(self.input_names)
        descriptors = [{"name": name, "shape": list(values[name].shape),
                        "dtype": values[name].dtype.str} for name in names]
        blobs = [values[name].tobytes(order="C") for name in names]
        # Keep the full canonical input bytes as the equality key. A hash-only
        # key would not itself prove complete input equality on a cache hit.
        key = self._context_bytes + b"\x00" + _json(descriptors).encode() + b"\x00" + b"".join(blobs)
        return key, sum(len(blob) for blob in blobs)

    def _encode(self, encodings):
        self._validate_binding()
        self._stats["requests"] += 1
        if not encodings:
            self._stats["empty_requests"] += 1
            return super()._encode(encodings)
        started = perf_counter_ns()
        key, input_bytes = self._input_key(encodings)
        entry = self._cache.pop(key, None)
        self._stats["key_and_lookup_ns"] += perf_counter_ns() - started
        self._stats["input_rows"] += len(encodings)
        self._stats["requested_input_tensor_bytes"] += input_bytes
        if entry is not None:
            self._cache[key] = entry
            shape, dtype, blob = entry
            self._stats["hits"] += 1
            self._stats["avoided_input_rows"] += len(encodings)
            self._stats["avoided_input_tensor_bytes"] += input_bytes
            self._stats["avoided_normalized_result_bytes"] += len(blob)
            # frombuffer alone would expose read-only cache storage; return a
            # fresh array with the same mutability as the original model.
            return self.np.frombuffer(blob, dtype=dtype).reshape(shape).copy()

        self._stats["misses"] += 1
        output = super()._encode(encodings)
        if output.shape != (len(encodings), DIMENSIONS) or output.dtype.str != "<f4":
            raise ValueError("Unexpected normalized semantic model output")
        blob = output.tobytes(order="C")
        self._stats["normalized_result_bytes"] += len(blob)
        size = len(key) + len(blob)
        if size > self.max_cached_bytes:
            self._stats["oversize_results"] += 1
            return output
        while self._cache and (self._cache_bytes + size > self.max_cached_bytes
                               or len(self._cache) >= self.max_entries):
            old_key, (_, _, old_blob) = self._cache.popitem(last=False)
            self._cache_bytes -= len(old_key) + len(old_blob)
            self._stats["evictions"] += 1
        self._cache[key] = (output.shape, output.dtype.str, blob)
        self._cache_bytes += size
        self._stats["peak_cached_bytes"] = max(self._stats["peak_cached_bytes"], self._cache_bytes)
        self._stats["peak_entries"] = max(self._stats["peak_entries"], len(self._cache))
        return output

    def cache_report(self):
        """Export counters and bounds only; no input tensors or source content."""
        return {**self._stats, "cached_entries": len(self._cache),
                "cached_bytes": self._cache_bytes,
                "max_cached_bytes": self.max_cached_bytes,
                "max_entries": self.max_entries,
                "accounting": "input-key bytes plus normalized-vector bytes; Python metadata excluded",
                "cold_at_instance_creation": True}

    def clear_cache(self):
        """Drop all encoded input/output bytes without changing scientific state."""
        self._cache.clear()
        self._cache_bytes = 0
