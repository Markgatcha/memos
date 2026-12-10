# Frozen lexical result

The frozen lexical change improves overall retrieval on the complete upstream
LoCoMo set, with a material multi-hop regression. It should be presented as a
tradeoff rather than an across-category improvement.

| Metric | Prior context adapter | Frozen lexical change | Difference |
|---|---:|---:|---:|
| Hit@10 | 82.4924% | 84.8638% | +2.3713 pp |
| Evidence recall@10 | 77.2001% | 79.4852% | +2.2850 pp |
| All-evidence recall@10 | 72.6034% | 74.8234% | +2.2200 pp |
| MRR@10 | 57.6894% | 60.9283% | +3.2389 pp |
| Multi-hop hit@10 | 74.8227% | 75.5319% | +0.7092 pp |
| Multi-hop evidence recall@10 | 46.7628% | 45.7103% | −1.0526 pp |
| Multi-hop all-evidence recall@10 | 22.6950% | 19.8582% | −2.8369 pp |

The complete evaluation submitted 1,986 questions. The unmodified MemOS scorer
excludes four questions with no reference evidence from recall aggregates,
leaving 1,982 scoreable questions. All evidence strings, including malformed
references, were left unchanged.

## Held-out evidence

For conversations 2–9 alone (1,680 scoreable questions), Hit@10 improves from
82.0833% to 84.1667%; all-evidence recall improves from 71.9643% to 73.9881%.
The paired hit comparison has 70 gains and 35 losses; the paired all-evidence
comparison has 68 gains and 34 losses. Exact two-sided paired sign probabilities
are 0.000821 and 0.000987 respectively. These are question-level comparisons;
questions from the same conversation can be correlated.

Multi-hop all-evidence recall on the held-out subset falls from 23.0126% to
19.2469%. No parameter, rule, or selected source was changed after this result.

## Mechanism and reproducibility

The change keeps the prior native MemoryBook index and weighting rules. It
strengthens support two utterances away and boosts an immediate reply only
when the query term occurs in an actual question sentence of the previous
utterance. No benchmark-specific topic vocabulary is added.

`lexical-freeze.json` records selection on conversations 0–1 and the source
hash before the full test. `dialogue.py` has SHA-256
`8db3378960e205571d9eafba9d18214ecc900887593b37632033d17fe34c43e5`.

One initial full test plus three subsequent fresh complete repeats produced
the same ordered ranking hash:
`57e082c677d8d2f5af5ee3432b1ca0ab9c78f7d63179acc10b97e9f5c0634c7a`.
The prior adapter's independently reproduced hash is
`349e7e837e6d88d6ca7c78dfb8ac8821f377077777f1ca483eb06133a2bfa011`.

The official reports are in `full-lexical-first/` and
`full-lexical-repeat3/`. Independent audits in both directories verify every
question identity, original evidence list, source membership, unique ten-slot
limit, and overall official metric to numerical precision. Runtime was measured
while a separate neural experiment was running and is descriptive only.
