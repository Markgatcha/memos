# Separate portable replay: complete observed parity

The separately installed environment completes all **525 original inputs** and
returns exactly the same ordered source-ID lists and official quality fields as
**each of the three original frozen trials**. The fixed validator reports
`OBSERVED_PORTABLE_PARITY_ON_ALL_ORIGINAL_INPUTS`. This run remains separate from
the original three-trial mean and standard deviation.

## Measured result

| Measure | Separate portable replay |
|---|---:|
| Original input questions | 525 |
| Scoreable / empty-gold questions | 387 / 138 |
| Original source messages | 24,696 |
| Hit@10 | 91.7312661498708% |
| Macro evidence recall@10 | 90.69767441860465% |
| All-evidence recall@10 | 89.6640826873385% |
| Complete execution duration | 707.145416222 seconds |
| Query p50 / p95 | 720.269979 / 1,223.874154 ms |
| Ordered-list differences against each original trial | 0 / 525 |
| Official quality differences against each original trial | 0 |

Execution `a8781e7f-5fd4-4787-9751-834b1139bca1` starts at
2026-12-11 09:11:44.200372 UTC and completes at 09:23:31.347820 UTC.
The real process exit and fixed validator exit are both zero. Complete outputs,
including empty-gold inputs and per-question timing, remain archived. Each
question uses its own original corpus and fresh store with the unchanged
`min(10,max(0,N-1))` cap. No source is added or deduplicated.

The original three-trial means remain **91.7313% / 90.6977% / 89.6641%** with
zero primary sample standard deviation. Their mean of per-trial p50 values is
740.440777 ms and mean total source-index construction cost is 349.440486 seconds.
The portable timing above is not added to those means. Trials 2 and 3 overlap on
the same host; neither series establishes a controlled speed improvement.

## Source and runtime identities

| Role | Identity |
|---|---|
| Scientific implementation used by all original trials | `33b2dd402067dbedc42658830634a81fb6a18f99` |
| Separately published portable harness | `8916d41abbe2022cbfa9bc631e580a66fbb230b9` |
| Original full-freeze SHA-256 | `5bb2a941570d6f6a914fc8b663205eebd62b43c501c1069d8350282bb201384c` |
| Portable-freeze SHA-256 | `39b2c2309188dc437617f9ea34c637e6674ed1b69d98240e22ee37ca16672f6e` |
| Original native binary SHA-256 | `e31e3bbed69978328b80b1f2dc27589b3833153dcdf3c31388d4ee231b2ca243` |
| Newly built native binary SHA-256 | `dde96c48fe5b3682a95611080dd4de6d5775ad9e397f995875720b43d3dcdba9` |
| Portable raw-output SHA-256 | `e6c5058ec7425ab99e8eedeb16e9998d7272698cf4b8b311dc3c1827b5c51886` |
| Fixed validator audit SHA-256 | `fc14baa1b9a4e53313bdb520665eea05803cf9f30c54f5b54d280c52a12c539f` |

The source is independently checked out at the scientific commit. A fresh private
Python environment builds its own native extension and installs the pinned
numerical/tokenizer packages. The actual runtime records Python, native binary,
package-file hashes, CPU/platform, ONNX settings and relevant environment values.
It hashes 1,300 installed files containing 120,165,761 bytes, along with the
32 original core source files. All original model files remain byte-pinned.
The original scientific freeze is read-only; runtime differences are recorded
separately, never replaced inside that freeze.

This is a new environment on the **same host**. It does not establish execution
on another machine, identical internal logits, parity on unseen inputs, or a
universal reproducibility guarantee. All public questions were already exposed
in earlier work. The result is observed historical replay parity.

## Complete evidence and independent checks

- [Original execution receipt](run-1/portable-execution.json) and
  [completion](run-1/completion.json).
- [Fixed validator audit](run-1/portable-audit.json) and
  [complete official scored output](run-1/portable-scored.json.gz).
- [Actual process result](run-1/execution-tool-result.json) and
  [validator process result](run-1/validator-tool-result.json).
- [Byte-for-byte archive manifest](run-1/ARCHIVE-MANIFEST.json): eight originals,
  258,353 bytes, exact original hashes; no inference repeated during copying.
- [Final independent audit](../../convomem-quality-portable-result-audit.json),
  with [separate checkers and retained execution logs](independent-audit/).
- [Published harness and all eleven successful CI jobs](../../portable-source-publication.json).

The independent checks rehash the actual installed runtime and source closure,
recompute the full original metric output in a separate process, and compare
all ordered source-ID lists and quality fields separately against each original
trial. They also retain parity with the previous hybrid through rank five.
An initial audit invocation encountered a shallow-Git parent-resolution limit;
its failed log remains, and the parent relationship is then checked from the
actual immutable commit header. A later audit-report string error and its fix
are also retained. These are audit-tool corrections; experimental source,
configuration, inference outputs and their original hashes remain unchanged.

The original frozen [three-trial report](../FULL-RESULTS.md) and
[portable implementation instructions](../portable/README.md) remain unchanged.
This later report records observed results without rewriting the pre-execution
protocol. External promotion and leaderboard acceptance are separate actions.
