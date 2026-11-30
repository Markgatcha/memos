# Retrieval checks in CI

A memory layer is only safe to upgrade if you can tell when recall got worse.
The **memos-verify** GitHub Action runs a retrieval eval against a corpus you
commit to your repository and fails the build when Hit@k drops below a
threshold, listing exactly which queries stopped finding their memories.

It needs no secrets: the default embedding provider, `model2vec`, ships inside
`@mem-os/sdk` and runs on the runner.

## Quick start

1. Commit a corpus (start from
   [`examples/github-actions/memos-corpus.json`](https://github.com/Markgatcha/memos/blob/main/examples/github-actions/memos-corpus.json)).
2. Copy
   [`examples/github-actions/memos-eval.yml`](https://github.com/Markgatcha/memos/blob/main/examples/github-actions/memos-eval.yml)
   to `.github/workflows/memos-eval.yml`.

```yaml
- uses: actions/checkout@v7
- uses: Markgatcha/memos/action@v1.6.28   # a release tag that ships the action, or its commit SHA
  with:
    corpus: memos-corpus.json
    k: "5"
    threshold: "0.8"
```

## The corpus

```json
{
  "memories": [
    { "id": "pref-pnpm", "content": "The team uses pnpm instead of npm.", "type": "preference" }
  ],
  "cases": [
    { "query": "Which package manager do we use?", "relevantIds": ["pref-pnpm"] }
  ]
}
```

- `memories` seed a fresh database on every run (ids are yours; the action
  maps them to whatever ids the SDK assigns, so reports always use yours).
- `cases` are the checks: a case **hits** when any of its `relevantIds` is in
  the top `k` results for `query`.
- To evaluate a database you already maintain, commit it and pass `db:`; the
  corpus can then be a plain `[{query, relevantIds}]` array of that
  database's memory ids.

Scoring is the same as `memos eval --corpus` (`runRetrievalEval` in
`src/eval.ts`): Hit@k is the fraction of cases that hit, MRR the mean of
`1 / rank` of the first relevant id. The action computes it through the SDK's
`search`, so it also works with SDK releases that predate the `memos eval`
command.

## Inputs

| Input | Default | Meaning |
|-------|---------|---------|
| `corpus` | (required) | Path to the corpus JSON |
| `db` | `""` | Existing MemOS database to evaluate instead of seeding one |
| `k` | `5` | Cut-off for Hit@k and MRR |
| `threshold` | `0.8` | Minimum Hit@k (0–1); below it the step fails |
| `embedding-provider` | `model2vec` | `model2vec` and `local-hash` need nothing; `ollama`, `openai-compatible`, `voyage`, `cohere` read their usual `MEMOS_EMBEDDING_*` env vars |
| `memos-version` | `1.6.27` | Exact `@mem-os/sdk` version; pin it so a release cannot move your baseline |
| `node-version` | `22` | Passed to `actions/setup-node`; `""` uses the runner's Node.js |
| `artifact-name` | `memos-eval-report` | Name of the uploaded report; `""` skips the upload |

Outputs: `hit-at-k`, `mrr`, `passed`, and `report` (path to the JSON report).

## What a failure looks like

The job log, the step summary, and the uploaded `memos-eval-report.md` all
carry the same report:

```text
## memos-verify: FAIL

| Hit@5 | **70.0%** (threshold 80.0%, -10.0 pp) |
| MRR   | 0.700 |

### Missed cases (3)

- `Which package manager do we use for JavaScript?`
  - expected: `fact-budget`
  - got top-5: `pref-pnpm`, `fact-oncall`, `pref-dark`, `fact-timezone`, `pref-tabs`
```

plus an error annotation:
`Retrieval regression: Hit@5 70.0% is below the 80.0% threshold (3 of 10 cases missed).`

The artifact holds `memos-eval-report.json` (every case with its retrieved
ids, Hit@k, MRR, latency), `memos-eval-report.md`, and the evaluated
`cases.json`. Bad inputs (missing corpus, threshold outside 0–1, a `db` path
that does not exist) fail with exit code 2 and a one-line message, so they
are easy to tell apart from a real regression (exit code 1).

## Running it locally

The action's script is plain Node.js and reads its inputs from the
environment:

```bash
npm install --prefix /tmp/memos @mem-os/sdk@1.6.27
MEMOS_VERIFY_SDK_DIR=/tmp/memos \
MEMOS_VERIFY_CORPUS=memos-corpus.json \
MEMOS_VERIFY_K=5 MEMOS_VERIFY_THRESHOLD=0.8 \
node action/verify.mjs
```
