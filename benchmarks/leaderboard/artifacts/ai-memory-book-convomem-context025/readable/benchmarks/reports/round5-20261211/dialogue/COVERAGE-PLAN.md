# Complete lexical coverage: predeclared semantic-work elimination

This second performance hypothesis follows the failed exact-batch reuse screen.
It uses a logical property of the already frozen selector, not observed gold
labels or quality errors. The previous cache candidate remains rejected.

## Fixed rule

The new optional class indexes every original message into a fresh native
store and defers the semantic index. It may omit semantic index/query encoding
only if all of the following hold:

- Requested output limit is exactly 10. Smaller or zero limits fall back.
- The original source set is nonempty and contains at most 40 coordinates.
- The actual original lexical forty-candidate list contains every original
  coordinate, with identical membership in the raw, native and page maps.
- The fixed selector's dense rank-fusion weight is zero.

Complete lexical coverage makes the semantic candidate union empty. Dense
ranks only affect the zero-weight term, so the same original candidate order,
two own/context reranker calls, lexical baseline protection and final selector
produce the same ranked coordinates. No source, question or returned budget
is removed or padded. No ranking, evidence or cross-question data is cached.

If any condition fails, the original HybridDialogue semantic/index/feature
path runs unchanged. Nonzero weights, incomplete coverage, an empty source or
a small output cap cannot take the shortcut. The original raw source is always
stored in full. Source audits explicitly record zero semantic sources when a
fresh eligible scope skipped encoding; they must never claim those vectors
were computed.

## Gates and measurements

1. Perform an input-only eligibility screen using all original questions and
   source messages, original lexical retrieval and the exact pinned tokenizer.
   Read no evaluator input, gold, answers or category labels; run no model
   inference. Fix the original selector and cap policy. Proceed only if at
   least **10% of original source embedding windows** can be omitted.
2. Test all logical guards with synthetic model outputs and source inputs.
   Compare a few preselected eligible real-source cases against the unchanged
   original using exact models, full own/context logits and ordered results.
   Original and candidate must use separate fresh source stores; model state
   is immutable, with no cross-question retrieval cache.
3. Before any complete new quality/performance evaluation, freeze the new
   worker/audit sources, model/configuration/runtime/data pins and a complete
   paired execution schedule. Require identical coordinates for all 525 input
   questions. All raw and scored rows, including empty gold, remain present.
4. Report all scheduled complete trials and all differences, not a fastest
   run. Measure native ingestion, lazy semantic work, reranking and complete
   elapsed time explicitly, along with resource/configuration identity. Lazy
   index timing cannot be compared as if the work disappeared rather than
   moved. Old Round 4 timings alone do not establish a controlled speed gain.

This is an exposed public regression set, with no hidden-test, statistical
significance or accepted-ranking claim. The new rule is never allowed to use
query IDs, source-label strings, answer text or evidence annotations.
