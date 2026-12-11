# Round 5 ConvoMem: complete three-trial result

**All three complete fresh trials reproduced the same 525 ordered result lists.**
The development-selected policy reached **91.731266% Hit@10, 90.697674% evidence recall@10 and 89.664083% all-evidence recall@10**. All three primary recall metrics improved over the previous frozen hybrid and the preserved published reference snapshot. This is a local, source-pinned historical regression result; it is not an accepted official leaderboard rank.

## Complete comparison

| Policy / preserved reference | Hit@10 | Evidence recall@10 | All-evidence recall@10 |
|---|---:|---:|---:|
| Native reference | 88.888889% | 87.338501% | 85.788114% |
| Previous frozen hybrid | 89.664083% | 87.984496% | 86.304910% |
| Preserved published snapshot | 90.956072% | 89.405685% | 87.855297% |
| Round 5 selected hybrid, all three trials | 91.731266% | 90.697674% | 89.664083% |

| Delta in percentage points | Hit@10 | Evidence recall@10 | All-evidence recall@10 |
|---|---:|---:|---:|
| Against native | +2.842377 | +3.359173 | +3.875969 |
| Against previous hybrid | +2.067183 | +2.713178 | +3.359173 |
| Against published snapshot | +0.775194 | +1.291990 | +1.808786 |

The sample standard deviation across the three repeat measurements is zero for every reported at-10 metric. These deterministic repeats test execution reproducibility; they are not additional independent datasets or evidence of zero generalization uncertainty.

## What changed and why it was selected

Only the hybrid context mixing weight changed from 0.75 to 0.25. For candidates beyond the protected baseline prefix, the unchanged selector now weights the cross-encoder logit for the message itself at 0.75 and the logit for its adjacent-turn context at 0.25. Dense candidate count stays 40, protected baseline count stays 5, and fusion/neighbor penalties stay zero. Original models, source texts, token windows, inference batches and output budget remain unchanged.

Before scoring, the source-only split and six alternatives were fixed. Complete session-content SHA groups yielded exactly 105 development inputs (4,822 original messages). One original feature pass was shared by all seven fixed selectors, then the unchanged official scorer evaluated them offline. The selected policy was the only candidate to meet the all-three non-regression plus at-least-one strict-improvement gate. Every alternative, including regressions and ties, is preserved in [development-scored/summary.json](development-scored/summary.json).

The developer partition had 76 scoreable questions and 29 empty-gold questions. Selection improved one multi-evidence result with no development losses. The fresh control exactly reproduced the previous hybrid on all 105 corresponding ordered outputs. Full evaluation then used new model inference for every question, including all 105 development examples; no feature replay was used for the full results.

The independent audit found that all 525 first-five prefixes and the complete at-5 metric objects still match the prior hybrid. Against that hybrid at-10, Hit has 8 wins / 0 losses / 379 ties; evidence and all-evidence recall each have 14 wins / 1 loss / 372 ties among the 387 scoreable questions. The remaining 420 historical-check inputs also improved on all three primary aggregates. These partitions are diagnostic only and did not change the frozen full gate.

## Integrity, exposure and continuation

Each full trial processes all **525 inputs**, retains **24,696 original source messages**, and maps only original source coordinates to original IDs. It preserves the **387 scoreable / 138 empty-gold** convention and per-question cap `min(10,max(0,N-1))`. Every question uses a fresh native/semantic source store. Source text, stored scope, semantic coverage, coordinate uniqueness and cap checks run before an output is accepted. The original official metric module is imported without modification.

All 525 examples were already publicly exposed in earlier rounds. This is now explicitly **ConvoMem-specific development selection**, followed by public historical regression; the 420 remaining examples are not an unseen test set, and the configuration is no longer described as untuned transfer. No rank claim beyond the preserved comparison snapshot follows from these measurements.

Before the full runs, the selected policy, scientific source/model/data/runtime hashes and stricter continuation gate were published as an immutable source closure. The first full trial passed all-three non-regression and at-least-one strict improvement against the prior frozen hybrid. Independent recomputation approved that gate. Exactly two additional fresh processes then ran the same complete policy and freeze. All three runs are retained; no favorable repeat was selected.

## Measured execution cost

| Trial | Full execution | Index build total | Search mean | Search p50 | Search p95 | Execution |
|---|---:|---:|---:|---:|---:|---|
| 1 | 692.129309 s | 345.658896 s | 658.782724 ms | 705.300542 ms | 1191.033145 ms | First complete run |
| 2 | 713.444404 s | 348.988020 s | 693.242648 ms | 757.080939 ms | 1193.488175 ms | Concurrent fixed repeat |
| 3 | 716.068042 s | 353.674541 s | 689.340828 ms | 758.940850 ms | 1141.880855 ms | Concurrent fixed repeat |

Trial 2 and trial 3 overlapped on the same host after the first gate and independent approval. Their recorded times are observations under shared-resource execution, not isolated performance comparisons. Model construction and complete source indexing are recorded separately from per-question search latency. This experiment establishes a quality gain; it makes no performance-improvement claim. The two separate performance proposals were rejected at their original screening thresholds and remain archived.

## Immutable evidence

- Scientific source commit: `33b2dd402067dbedc42658830634a81fb6a18f99`.
- Development source base: `e62b3014f606049ecd03352148d3f3440e8bfcf8`.
- Full freeze SHA-256: `5bb2a941570d6f6a914fc8b663205eebd62b43c501c1069d8350282bb201384c`.
- Full aggregate SHA-256: `d9065898e189fac37a02987b1f984e4f08e4c0ec683b1190a6f869e525beb51e`.
- Common ordered-ranking SHA-256: `5a22f479477008e1964a825de96a154f515ed71f64e26c902f4274672054db27`.
- Final independent three-trial audit SHA-256: `b983f2962dc16f8382c17333ffa3dd3d85c72d9fc3d92b47106c61f175129c6e`.

The final [independent audit](../convomem-quality-full-independent-audit.json) recomputes all three complete scored objects and audit objects, the full aggregate, source scopes and population, every ordered ranking and the development/historical diagnostics. Its status is `PASS_FULL_THREE_TRIAL_AUDIT`, with `passed=true` and `completedTrials=3`. The original development and preexecution audit files were not changed.

Primary evidence: [full aggregate](full-regression/summary.json), [first-trial audit](full-regression/trial-1/audit.json), [second-trial audit](full-regression/trial-2/audit.json), [third-trial audit](full-regression/trial-3/audit.json), [source closure](publication-closure.json), and [frozen running instructions](README.md).

A separate portable extension is being prepared outside the original closure. It will record any rebuilt native/runtime identity in a new receipt and compare against all three archived trials. It is not part of these three original trials, and this report makes no portable, cross-host or cross-runtime parity claim before that separate validation is actually completed.
