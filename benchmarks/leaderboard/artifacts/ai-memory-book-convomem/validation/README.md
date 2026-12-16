# Actual package validation

These files document setup and offline verification. **No benchmark query or
model inference was run to validate this package.** The original six actual
native/hybrid executions remain under `../archived/`.

| Check | Actual outcome | Receipt |
|---|---|---|
| Clean native-only sparse setup | Passed: fresh source/core/MemOS checkouts, native wheel build/install, six dataset downloads and pinned source/evaluator preparation, Node 24, Python 3.12, all 32 loaded core hashes | `clean-native-preflight.json`, `clean-native-preflight.log` |
| New compiled binary binding | Passed: actual new binary `c6490afe05ede0b79ebb9e924ec9e093199bb0c7a6c125cdb288d8750ca5d87a` differs from archived `e31e3bbed69978328b80b1f2dc27589b3833153dcdf3c31388d4ee231b2ca243`; a separately labeled local freeze preserves scientific fields | `clean-native-execution-freeze.json` |
| Prepared native/hybrid setup | Passed: pinned source, input split, actual native core, numerical dependency versions and all five model file identities verified; no model session or query execution requested by this preflight | `prepared-preflight.json`, `prepared-native-execution-freeze.json`, `prepared-hybrid-execution-freeze.json` |
| All-six archive rescoring | Passed: unchanged native/hybrid scorers in separate original-freeze mirrors; every decompressed scored output and all six gzip byte hashes identical | `all-six-archived-verification.json` |
| Portable boundary controls | 17 passed under Python `-O`, including direct prepared-mode work-inside-source/cache rejection before writes, output alias and symlink rejection, new binary fixture separation, scientific-pin mutation rejection, original receipt rebinding rejection and missing gated-repeat rejection | `packaging-guards.json` |
| Complete clean-bootstrap output path | The same six archive results and 17 controls also passed using the freshly downloaded sparse source checkout and newly prepared input cache, including explicit hybrid audit-JSON equality | `clean-all-six-archived-verification.json`, `clean-packaging-guards.json` |
| Static package validation | Ruff check/format, Bash syntax and every packaged JSON document passed | `static-checks.json` |

`commands.json` records exact commands and original paths for this validation.
Those paths are receipts, not required reproduction destinations. Use fresh
paths in the documented CLI. `check_packaging.py` has source/cache/preflight
arguments and can rerun the same offline controls into a fresh external report.

The generated execution-freeze examples here are **not** the original freezes
and are not the bindings of any archived benchmark run. Their timestamps and
local runtime fields identify zero-query setup checks. Synthetic binary hashes
appear only inside disposable guard fixtures, never as measured model results.

The clean setup route tested here was native-only. The existing prepared model
cache was verified separately for the hybrid route. The default full local
native-plus-hybrid inference sequence was not rerun end to end for packaging.
Neither these preflights nor rescoring are counted as additional benchmark runs.
