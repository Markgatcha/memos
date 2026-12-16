# AI-Memory-Book on LoCoMo, Track A

This entry measures evidence retrieval with at most ten individual utterances per question. It covers all ten conversations, all five categories and 1,986 queries. The shared scorer excludes the four questions with no evidence, leaving 1,982. The minimum session count is 19.

| Configuration | Hit@10 | Evidence recall@10 | All evidence@10 | Runs |
| --- | ---: | ---: | ---: | ---: |
| Native turn recall | 66.15% | 60.99% | 56.56% | 3 |
| Dialogue context v1 | 82.49% | 77.20% | 72.60% | 3 |

All three repeats produced the same ordered ID lists within each configuration. All three metric standard deviations were zero. The candidate retrieved at least one relevant ID on 1,635 questions and retrieved all of them on 1,439. Against native recall, 356 questions gained a hit, 32 lost a hit and 1,594 kept their previous hit outcome. The candidate had 30 short lists, including four empty lists. No padding or score adjustment was applied. Multi-hop all-evidence recall remains low at 22.70%.

## Reproduction

Use the repository checkout containing this entry. The base MemOS revision was `aa01c7e9efddf81a2b0ab75747315ca7431a7ebc`. On Linux, install Git, Bash, gzip, GCC, uv, CPython 3.12 with SQLite FTS5, and Node 24. Use a fresh output directory each time.

```bash
bash benchmarks/leaderboard/artifacts/ai-memory-book/reproduce.sh ai-memory-book-replay
```

The script fetches the pinned [AI-Memory-Book core](https://github.com/Afloat16/AI-Memory-Book/tree/856775d4e0d7fde81fb7ccc922b9922dff2cdd7f), builds its native extension in an isolated environment and decompresses the reference JSONL files into the work directory. It runs both configurations three times from scratch. Each run starts a fresh Python process with one isolated in-memory SQLite database per conversation. The program checks every candidate question record apart from elapsed time, both configurations' ordered rank digests and their full @10 metrics. It writes new JSONL files and a summary in `ai-memory-book-replay/results/`. A difference raises an error. The hardware, measured times, source hashes, per-category scores and ordered-list digests are recorded in [measurement.json](measurement.json). The recorded JSONL checksums apply after decompression.

Recorded on Linux x64, AMD EPYC 9V74, CPython 3.12.16, SQLite 3.53.1, Node v24.22.3. The submission uses the median of 5,958 in-process candidate query times and the mean total index build time per complete repeat. Build time includes database setup, ingestion and source mapping. Query time excludes Python startup, transport, scoring and serialization. Measurements depend on host load.

## Method and limitations

The standalone Node driver follows the raw ingestion, conversation isolation, question order and evidence filtering of [bench-vendors.ts](../../../../scripts/bench-vendors.ts). It imports [bench-metrics.ts](../../../../scripts/lib/bench-metrics.ts) unchanged. Only speaker and raw text grouped by session, followed by question strings, enter the Python process. The source IDs, categories, gold evidence and answers stay outside retrieval. Original speaker prefixes are retained. No caption, summary, fact extraction, generated header, embedder, reader, LLM or judge is used. Session timestamps are monotonically assigned for reproducible tie breaks.

The native control uses `MemoryBook.recall` with turn segmentation, ten pages, a nonbinding character budget and relevance ordering. The opt-in extension in [dialogue.py](dialogue.py) uses the same MemoryBook turn pages and their Porter FTS5 body index. For each content term, the best match within three positions on either side in the same session contributes an inverse-frequency score with distance decay. Speaker names are soft ranking features. Personal statements get a modest boost, and impersonal questions get a discount. Each returned turn occupies a separate slot. The engine returns at most ten source coordinates, and the driver maps them to the original IDs. The extension ranks before the scorer sees any results. These numbers do not establish a controlled comparison with systems using a different embedding stack.

The first two conversations served as public development data. Two alternatives, one using prefix fallback and revised speaker weights and another adding wider proximity weights, gave 84.11% and 84.44% Hit@10 there. The original 84.77% configuration was retained before scoring the rest. On conversations 2–9 alone, native and context Hit@10 were 66.07% and 82.08% across 1,680 scored questions. The full result includes the development conversations. The separate split is a diagnostic on public data.

## Attribution

[LoCoMo](https://github.com/snap-research/locomo) by Maharana et al., *Evaluating Very Long-Term Conversational Memory of LLM Agents* (ACL 2024), is distributed under [CC BY-NC 4.0](../../../../scripts/dataset/locomo/LICENSE.txt). The per-question research artifacts use that license and contain question identifiers, reference and predicted IDs, category, counts and latency. They omit source dialogue, question text and answer text.
