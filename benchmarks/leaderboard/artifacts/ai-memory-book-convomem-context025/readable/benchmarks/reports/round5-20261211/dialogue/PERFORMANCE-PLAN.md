# Frozen-direction performance experiment: exact semantic input batches

This new experiment begins from the published Round 4 hybrid. It does not
modify that experiment, its outputs, its evaluator or its scientific sources.
The hypothesis was chosen from code and measured cost structure, before any
new source-repeat count or model execution. No quality labels are needed to
select this performance direction.

## Single proposed mechanism

Reuse only the normalized semantic vectors for a complete, exactly equal
model input batch. Keep the original 32-window `encode_pages` batching,
original per-query window batching, padding and float32 normalization.
The full key contains model identity/fingerprint, numerical runtime, provider
and session settings, `output_names=None`, `run_options=None`, each input
name/dtype/shape and all actual padded tensor bytes. A hit uses full byte-key
equality, not a content hash alone.

The fixed candidate uses a 64 MiB accounted input-key-plus-vector LRU budget
and 1,024-entry ceiling. Python metadata is separate and the real process
memory must be reported. Every fresh full trial starts a new process and cold
model cache. There is no persistent cache, ranking cache, source-ID cache or
cross-trial warm start. Each question still builds its own native store and
source-vector coordinate mapping from all original messages. Application
callers must create a separate cache instance for a different tenant/owner.

## Gates before promotion

1. Pass offline controls for exact batch identity, padding/order/attention/type
   changes, unchanged source-ID mapping, duplicate source preservation, output
   immutability, binding changes, bounded eviction and cold instances.
2. Count identical source-only model batches with the frozen tokenizer and
   fixed budget, without model inference or gold access. If reuse is too small
   to justify a complete cost trial, retain the negative result and stop this
   direction rather than selecting a different budget on full data.
3. If justified, run real model equivalence controls against the unchanged
   SemanticModel, then freeze source/runtime/model/data/configuration pins.
4. Compare full-case original and cached outputs under the same source, model,
   candidate/returned budgets and evaluator. Require identical ranked source
   coordinates for every question, and disclose any numerical drift. The
   source-only worker receives no evaluator metadata.
5. Report all predeclared complete runs, cache misses/hits/input and output
   byte accounting, indexing/query/full wall time, setup and process memory.
   Preserve unsuccessful candidates and the previous valid submission. A
   speed gain on these exposed public cases is not a hidden-test or accepted
   leaderboard claim.

The proposed first screening threshold is at least 10% avoided embedding rows
under the fixed cold LRU, to justify the cost of fresh full original/candidate
inference. This threshold governs whether to measure performance; it never
changes which benchmark questions are kept or their retrieval budgets.
