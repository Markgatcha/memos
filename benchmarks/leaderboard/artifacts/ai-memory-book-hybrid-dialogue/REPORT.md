# Three complete hosted trials: frozen hybrid dialogue retrieval

The candidate passes the frozen full-corpus non-regression rule in all three complete hosted trials. The headline is the mean of **all three** trials, including the first trial’s all-evidence tie. This artifact bundle is published before the manifest update. The active MemOS JSON manifest identifies the selected result and immutable artifact revision; the preceding 88.0928% Hit@10 submission remains preserved.

**The previously exposed conversations 2–9 lose all-evidence recall in every trial.** Full-corpus gains are small, the development subset contributes to the all-evidence improvement, and adversarial and single-hop all-evidence scores decline. These are public regression results, not evidence from a new hidden holdout or an accepted leaderboard rank.

Sources: [complete three-trial verification](three-trial-verification.json), [raw receipts](trials/), [verified GitHub artifact provenance](github-artifact-provenance.json), and the [independent upstream archive](https://github.com/Afloat16/AI-Memory-Book/blob/148509c38389efbc04ce4e785d382cb6c7bda787/benchmarks/reports/round4-20261211/dialogue/FINAL-THREE-TRIALS.md).

## All-three means and sample standard deviations

Each trial submitted 1,986 questions. The unchanged MemOS scorer excludes four empty-evidence questions from recall metrics, giving 1,982 scoreable questions. Percentages and percentage-point changes are shown below; JSON stores fractions. Standard deviations use n−1.

| Metric | Paired baseline mean | Hybrid mean | Paired gain (pp) | Hybrid sample SD (pp) |
| --- | ---: | ---: | ---: | ---: |
| Hit@10 | 88.109654% | 88.731921% | 0.622267 | 0.077070 |
| Macro evidence recall@10 | 82.889911% | 83.336109% | 0.446198 | 0.071518 |
| All-evidence recall@10 | 78.254289% | 78.321561% | 0.067272 | 0.077070 |

The baseline is the fresh preserved forty-candidate neural trace from each same trial. Its own scores and rankings vary across runs; the comparison does not substitute the earlier historical baseline mean.

| Trial | Hybrid Hit@10 | Hybrid macro recall@10 | Hybrid all-evidence@10 | Net Hit successes | Net all-evidence successes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 88.647830% | 83.266034% | 78.254289% | 11 | 0 |
| 2 | 88.748739% | 83.333306% | 78.304743% | 12 | 1 |
| 3 | 88.799193% | 83.408987% | 78.405651% | 14 | 3 |

Paired all-evidence gains/losses are **50/50, 49/48 and 51/48**. Hit gains/losses are **48/37, 49/37 and 50/36**. None of the completed trials is excluded, and ties are not described as strict improvements.

## Development and previously exposed regression subsets

This round selected on conversations 0–1 only. All public conversations had already been exposed in preceding project rounds. The full result includes 302 scoreable development questions and 1,680 questions in the previously exposed 2–9 regression subset.

| Subset | Metric | Baseline mean | Hybrid mean | Change (pp) |
| --- | --- | ---: | ---: | ---: |
| Development 0–1 | Hit@10 | 90.176600% | 91.280353% | 1.103753 |
| Development 0–1 | Macro evidence recall@10 | 85.969463% | 87.064018% | 1.094555 |
| Development 0–1 | All-evidence recall@10 | 82.119205% | 83.222958% | 1.103753 |
| Exposed regression 2–9 | Hit@10 | 87.738095% | 88.273810% | 0.535714 |
| Exposed regression 2–9 | Macro evidence recall@10 | 82.336325% | 82.665973% | 0.329649 |
| Exposed regression 2–9 | All-evidence recall@10 | 77.559524% | 77.440476% | -0.119048 |

The exposed subset has **4, 1 and 1 fewer all-evidence successes** than its same-run baseline. Its mean all-evidence decline is 0.119048 percentage points. It is not appropriate to describe the candidate as improving every subset.

## Category tradeoffs

| Category | Scoreable questions | Baseline all-evidence mean | Hybrid all-evidence mean | Change (pp) |
| --- | ---: | ---: | ---: | ---: |
| adversarial | 446 | 94.843049% | 93.721973% | -1.121076 |
| multi_hop | 282 | 26.241135% | 27.777778% | 1.536643 |
| open_domain | 92 | 31.521739% | 37.318841% | 5.797101 |
| single_hop | 841 | 91.914388% | 91.319857% | -0.594530 |
| temporal | 321 | 78.504673% | 79.023884% | 0.519211 |

The generic semantic pool improves multi-hop and open-domain evidence coverage, while adversarial and single-hop all-evidence coverage decline. Complete Hit, macro recall and all-evidence category values remain in the verification JSON.

## Measured costs and run variation

| Trial | Complete-trial candidate p50 (ms) | Sum of indexing seconds | Sum of model-load seconds |
| --- | ---: | ---: | ---: |
| 1 | 802.924971 | 93.456229 | 5.362153 |
| 2 | 980.786213 | 101.767431 | 5.905145 |
| 3 | 845.820810 | 75.674618 | 5.479879 |

The manifest latency is the arithmetic mean of the three complete-trial p50 values: **876.510665 ms** (sample SD 92.817325 ms). It is not an average of shard medians or the pooled 5,958-query p50. Mean indexing cost is **90.299426 seconds**, obtained by summing a trial’s indexing durations before averaging trials. Model loading is reported separately; installation and downloads are outside these timings.

Baseline latency and baseline indexing cost remain **null/unmeasured** in shared-quality mode. Candidate timings measure its actual search, including feature generation and selection. Five disjoint conversation-pair jobs form one trial, so the fifteen jobs form three trials. Their CPU hardware can differ; worker-time sums do not measure parallel wall-clock time. These data cannot establish a baseline-versus-candidate speed advantage.

Compared with trial 1, repeats 2/3 change 387/215 baseline ordered lists and 528/289 hybrid ordered lists. The cause is not established. The verifier reports the observed variation and never requires a preferred rank hash.

## Reproduction and packaging validation

- The actual clean sparse `reproduce.sh --verify-only` command completed: immutable experiment/core/input checkouts, native compilation, pinned Python packages, Node 24 and all five downloaded model files were verified. See `bootstrap-validation.json` and `bootstrap-preflight.log`.
- Both actual CPU model sessions initialized with the frozen 2/1 thread settings, executing zero queries. See `bootstrap-runtime-validation.json`. Generated caches were later removed to recover disk space; all receipts were retained.
- The strict three-trial offline CLI independently rescored all actual hosted trials. Every complete per-question file and merged measurement matched the hosted output byte for byte.
- `packaging-guard-checks-v2.json` records 16 checks, including corrupted gold/source/category rows with recomputed hashes, incomplete/duplicated trials, symlink aliases, and varying baseline/sample-statistic handling. A serial-local receipt-shape fixture passed through the real CLI with one all-conversation shard per trial and one shared local run ID plus distinct trial IDs. Those fixtures are not benchmark trials.
- New Python files pass MemOS-configured Ruff checks and formatting; the shell wrapper passes syntax checks. No frozen algorithm, core, model, dataset or scorer file was modified.
- **The default command performing three fresh local inference trials has not been run end to end.** The measured quality evidence is the three real hosted runs; local work validated clean setup, CPU model loading and offline receipt replay.

## Immutable provenance and publication

The native core remains version 0.13.0 at `856775d4e0d7fde81fb7ccc922b9922dff2cdd7f`. The experiment/reproduction source is `653dce2fc023fadbf422fb77e62c09f6017edc17`. Trial 1 ran that commit in [run 48711223964](https://github.com/Afloat16/AI-Memory-Book/actions/runs/48711223964). Trials 2/3 ran `fd77b6cd10d8f687376f473e2b0240e7ba8816a0` in [run 48713461777](https://github.com/Afloat16/AI-Memory-Book/actions/runs/48713461777); their frozen eight ranking/harness hashes, 32 core hashes and all model/input identities are unchanged.

The complete original ZIP archives and independent report are additionally preserved at [AI-Memory-Book commit 148509c](https://github.com/Afloat16/AI-Memory-Book/tree/148509c38389efbc04ce4e785d382cb6c7bda787/benchmarks/reports/round4-20261211/dialogue). This portable bundle retains all 18 ZIPs and API metadata, all fifteen extracted shard directories, three complete raw results, and the original predecessor manifest. `github-artifact-provenance.json` verifies every ZIP against its GitHub metadata digest and every extracted member against that ZIP.

Publish this complete artifact tree first. In a subsequent commit, update only `benchmarks/leaderboard/ai-memory-book-retrieval.json` to the all-three mean/sample-SD result and an immutable URL for this already committed bundle. Preserve the old neural bundle, its 88.0928% result and the independent LongMemEval submission. Maintainer acceptance or a public rank is a separate step.

MemOS documentation calls for three-run means and clean reproduction. Its referenced `benchmarks/leaderboard.schema.json` is still not present in the reviewed checkout, so no unavailable schema-validator success is claimed.
