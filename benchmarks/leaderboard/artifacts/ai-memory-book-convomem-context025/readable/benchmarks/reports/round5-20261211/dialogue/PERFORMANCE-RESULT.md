# Exact semantic batch reuse: rejected at the source-only screening gate

**Decision: do not promote or use this cache for the ConvoMem candidate.**
The predeclared 10% source-window reuse gate failed. This result is a useful
negative experiment; it is not a retrieval-quality improvement or a measured
speedup, and it must not alter any active leaderboard manifest.

## What was actually checked

The [plan](PERFORMANCE-PLAN.md) fixes one implementation and a 64 MiB accounted
input-key/vector budget, with at most 1,024 cache entries. The proposed cache
keeps complete model input tensors, including actual batch shape, padding,
attention and token types, under full byte equality. It preserves the original
32-window batching and caches normalized vectors only. Each source store and
coordinate map remains fresh. Runtime/model/session identity and output/run
options are included in its binding, and returned arrays are independent
copies. No gold, category, answer, source ID or ranking is used for caching.

[Twelve offline controls](synthetic-controls.log) passed under Python `-O`.
They deliberately exercise batch-dependent synthetic outputs, padding/order/
mask/type changes, duplicate source rows, source-ID remapping, output mutation,
model/runtime/provider changes, bounded eviction and cold separate instances.
These are synthetic implementation contracts, not model-quality measurements.

The real pinned tokenizer and a verified model session were then initialized
to bind exact model/runtime/session settings. The screen used the unchanged
source-only ConvoMem input hash and counted the exact input batches generated
in original order. **No ONNX model inference and no retrieval query was run.**
The [complete screen](batch-reuse-screen.json.gz) retains all per-case counts,
source/configuration hashes, identity, limits and costs of counting.

## Observed cold-cache reuse

| Quantity | Result |
|---|---:|
| Original questions retained | 525 |
| Original source messages retained | 24,696 |
| Distinct complete source corpora | 525 |
| Source embedding windows | 24,709 |
| Source embedding batches | 1,038 |
| Reused source batches / windows | **0 / 0** |
| Source windows avoided | **0.0000%**, below the fixed 10% gate |
| Query embedding batches / rows | 525 / 525 |
| Reused query batches / rows | 5 / 5 |
| Peak accounted input-key plus vector bytes | 54,612,371 |
| Counting time, excluding model initialization | 2.63 seconds |

The five query-row repeats cannot avoid the dominant source embedding work.
The input-only result therefore provides no reason to spend complete fresh
inference runs on this candidate. No alternative cache budget or per-document
reuse policy was selected after observing these counts. Source text was not
deduplicated, reordered, dropped, or changed to manufacture more cache hits.

## Why the safer equality rule matters

The frozen int8 model consumes padded batches. A vector for one document may
depend on its complete batch's padding or dynamic quantization behavior.
Reusing a single document's vector after moving it into a different batch would
not preserve the original full input. The proposed implementation intentionally
uses complete exact tensor keys and full batch equality. This screen only
rejects that explicitly bounded mechanism for this input sequence; it does not
prove that every future batching or caching method is ineffective.

## Scope and continuation

The unchanged Round 4 hybrid and native results remain the valid quality
evidence. No new speed, score, rank or generalization claim follows from this
screen. Actual full inference and empirical original/cached output parity were
**not run**, because the prerequisite resource gate failed. No model or
retrieval configuration was changed in the existing code path or submission.

The implementation, tests, predeclared rule and all screening output remain
available so the failed direction is not silently discarded. Further work
should address new source inference cost or candidate selection directly,
rather than relying on exact repeated source batches that are absent here.

The archived screen uses deterministic gzip to keep repetitive per-case rows
compact. Decompression reproduces every original JSON byte; raw and packed
hashes are recorded in [screen-packaging.json](screen-packaging.json). The
unchanged screening program still emits its original plain JSON output.
