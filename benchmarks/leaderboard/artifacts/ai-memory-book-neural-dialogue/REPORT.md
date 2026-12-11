# Frozen dialogue retrieval evaluation — 10 December 2026

## Result and scope

The optional local neural reranker improves both overall evidence retrieval and
multi-hop all-evidence retrieval over the previous valid context baseline.
The headline uses **all three completed fresh CI trials**, with sample standard
deviation calculated using the n−1 denominator. The earlier local full run is
reported separately and remains in the package; no preferred run replaces a
completed CI trial.

| Route | Hit@10 | Evidence recall@10 | All-evidence recall@10 | MRR@10 | Multi-hop all-evidence@10 |
|---|---:|---:|---:|---:|---:|
| Previous context baseline | 82.4924% | 77.2001% | 72.6034% | 57.6894% | 22.6950% |
| New lexical control | 84.8638% | 79.4852% | 74.8234% | 60.9283% | 19.8582% |
| Selected neural, three-CI mean | 88.0928% | 82.8773% | 78.2375% | 66.3095% | 26.2411% |

| Selected neural metric | Three-CI mean | Sample standard deviation |
|---|---:|---:|
| Hit@10 | 88.0928% | 0.0000 pp |
| Evidence recall@10 | 82.8773% | 0.0180 pp |
| All-evidence recall@10 | 78.2375% | 0.0291 pp |
| MRR@10 | 66.3095% | 0.0609 pp |
| nDCG@10 | 68.2748% | 0.0528 pp |

Relative to the old context baseline, the three-CI mean improves Hit@10 by
5.6004 percentage points, evidence recall by
5.6772 points, and all-evidence recall by
5.6340 points. Multi-hop all-evidence
recall increases from 22.6950% to 26.2411%. The separately frozen lexical
experiment improves overall metrics but reduces multi-hop all-evidence recall
to 19.8582%; that regression is retained as an explicit tradeoff.

All **1,986** dataset questions were submitted. The unchanged MemOS scorer skips
four empty-evidence questions in recall metrics, leaving **1,982** scoreable
questions. Nothing was filtered based on success, category, or latency.
Complete official metrics, individual source IDs, timing, and independent
comparison receipts are retained in each run directory.

## Three CI trials and the earlier local run

| Trial | Hit@10 | Evidence recall | All-evidence recall | MRR | Full neural minutes | Per-query p50 ms |
|---|---:|---:|---:|---:|---:|---:|
| Local first | 88.0928% | 82.8877% | 78.2543% | 66.3446% | 28.21 | 823.46 |
| CI repeat 1 | 88.0928% | 82.8566% | 78.2038% | 66.2392% | 32.07 | 986.98 |
| CI repeat 2 | 88.0928% | 82.8877% | 78.2543% | 66.3446% | 18.42 | 566.83 |
| CI repeat 3 | 88.0928% | 82.8877% | 78.2543% | 66.3446% | 17.41 | 535.92 |

The mean of the three CI per-run p50 values is **696.5734 ms**. This is
not a pooled latency median. Mean recorded index construction is **0.899097
seconds**. These timings describe the retrieval trials; environment installation
and model download add setup time. The neural route uses a roughly 23 MB int8
ONNX file, a local tokenizer, CPU inference with two intra-op threads, and no
paid API. Three serial full runs take roughly three times the per-trial duration.

The local run and CI repeats 2 and 3 share ordered-rank SHA-256
`6de6b9d63d9b92bbb421da7dae92ad380a33b0696b98bd5bc2c6167647a94581`.
CI repeat 1 has hash
`ee2aa2885c25c2ae43f9ddfa10d978f0af5ec54cf2cf1e446f52f4ca67792ea7`.
It changes **1,107** ordered top-ten lists, **284** selected sets, and **six**
retrieved-evidence counts relative to the local first run. Hit@10 remains equal
but evidence recall, all-evidence recall, MRR, and nDCG have nonzero dispersion.
All runs have matching frozen source and input hashes. CI repeat 1 reported an
AMD EPYC 7763 CPU while repeats 2–3 reported EPYC 9V74; this is an observed
association and does not demonstrate the cause of the numerical differences.
The baseline control agrees exactly across the trials. The three local lexical
repeats also agree exactly in their recorded rankings and metrics.

`neural-three-ci-verification.json` contains the headline statistics and every
trial. `neural-all-four-verification.json` separately combines the local first
run with all three CI runs. `neural-rank-differences.json` enumerates the observed
retrieved-evidence differences. `github-artifact-provenance.json` identifies
workflow run 48510514667, source commit e2c58e5ff9f330b7cf051ca57124b35c464f25f5,
and all three independently downloaded artifact digests.

## Held-out evidence and category tradeoffs

Conversations 0–1 supplied 304 development questions, of which 302 are scoreable.
Conversations 2–9 supplied 1,680 scoreable held-out questions. Both selected
sources were frozen before any full-test result was inspected. On held-out
conversations, the three-CI mean is **87.7183% Hit@10**,
**82.3214% evidence recall**, and
**77.5397% all-evidence recall**,
compared with baseline 82.0833%, 76.6343%, and 71.9643% respectively.
`heldout-three-ci-verification.json` preserves each held-out measurement and its
sample dispersion. The local first run alone gained 101 held-out hit successes
and lost six; it gained 101 all-evidence successes and lost seven. These are
paired counts from the same questions, not an independent generalization study.
The full benchmark headline includes development conversations and is disclosed
as such.

| Category | Scoreable questions | Baseline all-evidence | Lexical all-evidence | Neural three-CI mean all-evidence |
|---|---:|---:|---:|---:|
| adversarial | 446 | 86.10% | 90.58% | 94.84% |
| multi_hop | 282 | 22.70% | 19.86% | 26.24% |
| open_domain | 92 | 27.17% | 29.35% | 31.52% |
| single_hop | 841 | 86.09% | 89.42% | 91.87% |
| temporal | 321 | 75.39% | 76.01% | 78.50% |

## Frozen ranking design

The retrieval process receives only raw speaker/text sessions and the question
string. Dates, image captions, generated summaries, answers, evidence IDs,
category labels, and question IDs are not retrieval inputs. Every returned slot
is a single original utterance; at most ten distinct utterances are returned.
Neighboring utterances affect rank scores but do not combine multiple evidence
units into one returned slot.

The lexical experiment retains the original FTS5 Porter search and increases
two-turn context contributions. It also strengthens an immediate answer when a
query term appears in an actual question sentence in the preceding utterance.
All rules are general text and dialogue features; no benchmark topic or query
identifier is embedded in the ranker.

The neural route is a separate frozen candidate, importing the original baseline
rather than the new lexical module. It produces a fixed forty-candidate lexical
pool, scores each candidate's raw utterance and a local ±1-utterance context,
and combines 0.25 × raw logit + 0.75 × context logit + 12 × log(relative lexical
score). The model is `cross-encoder/ms-marco-MiniLM-L6-v2` pinned at revision
`233902d25c440f23af6f7d6e94d2946bac0bee0a`. The retrieval module SHA-256 is
`399f515d60da01aa63e82671a2e0088847ba7fee3860b2f74a52e5b279ef8939`.
No model API or generative answering stage is involved.

## Development and verification record

`iteration-scores.jsonl` preserves **213** scored development entries, including
negative trials, and `neural-conv0-screen.json` preserves nine additional early
screening entries. Experimental source and configuration grids are included.
Neither selected module was modified after held-out testing. The development
feature cache contains numeric features and identifiers, with no raw conversation
or question text. Cached eighty-candidate inference was used to evaluate budget
choices; a fresh forty-candidate development pass changed five ordered lists
while leaving aggregate Hit, recall, all-evidence, and MRR unchanged. Every full
reported trial used fresh inference. The initial neural freeze time and observed
worker checkpoints are in `neural-execution-proof.json`.

The scorer is the original `scripts/lib/bench-metrics.ts` at SHA-256
`b057679e1e1b1376605f3ee3dd01b4881f134869fc70c4534469680546581dd8`.
The full LoCoMo data SHA-256 is
`79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4`.
Independent audits recomputed aggregate metrics from the complete per-question
records, checked source-slot membership and uniqueness, and verified all 1,986
question/evidence mappings. Reproduction verifies frozen inputs and code,
reruns the original scorer, and records each observed ranking hash. It does not
force neural outputs to match a selected reference hash.

## Reproduction and provenance

From a clean MemOS checkout containing this artifact, run:

```bash
bash benchmarks/leaderboard/artifacts/ai-memory-book-neural-dialogue/reproduce.sh
```

The default is three fresh complete neural trials. `--verify-only` prepares the
pinned runtime and inputs without inference. `--route lexical --trials 3`
reproduces the lexical control. Prerequisites and explicit-path options are in
`README.md`. The optional core wrapper template requires a reviewed immutable
MemOS artifact commit before use and forwards arguments such as `--verify-only`.

The local packaging check fetched fresh pinned core/MemOS checkouts, rebuilt and
installed the native extension, and verified source/model/data/runtime hashes.
It reused local model and Python dependency caches; it is not described as an
all-from-network install. Guards were exercised under outer `PYTHONOPTIMIZE=1`:
reference output aliases, incomplete repeats, duplicated run paths, existing
aggregates, and an unfilled wrapper pin were rejected without overwriting
historical measurements. The frozen auditors run with optimization disabled.
A separate hosted clean bootstrap preflight is the network-install gate.

The package contains no full dataset text or model weights. The bootstrap
fetches immutable inputs and verifies SHA-256 before use. LoCoMo is attributed
to Maharana et al. (2024) and carries CC BY-NC 4.0; the model card declares
Apache-2.0 and identifies MS MARCO training. See `NOTICE.md` and `licenses/`.
The previous valid 82.49% baseline manifest is retained unchanged as
`previous-valid-manifest.json` and remains in the older MemOS artifact sibling.

The portable wrapper invokes the unchanged historical replay once per trial,
then independently audits each explicit run directory and aggregates all
requested runs. This retains its frozen bytes while avoiding the historical
multi-trial rank-equality assertion. An orchestration fixture test supplied the
three saved CI receipts only at that subprocess boundary; the real input/hash
checks, independent audits, and variable-score aggregation passed. It performed
no new inference and contributes no new quality measurement.
