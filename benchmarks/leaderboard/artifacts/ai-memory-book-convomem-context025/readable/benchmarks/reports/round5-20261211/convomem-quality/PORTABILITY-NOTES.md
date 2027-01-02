# Portability boundaries and a possible replay extension

Status: **read-only design note. No portable replay implementation or additional
model inference has been created for this note.** Recorded 2026-12-11T08:36:44.972819+00:00.

This is a companion to the already published source closure at
`33b2dd402067dbedc42658830634a81fb6a18f99`, tree
`6278c553f445905d5174b0561a669d03ddb94a94`. It is outside that frozen 87-file
closure. The original freeze, scripts, README and scientific evidence remain
unchanged. Full-regression evaluation has priority; any portable implementation
is a later, separately recorded activity after the first full-run gate passes.

## Current claim boundary

The current commands document execution against the verified caches in this
session. They do **not** establish a bootstrap that reproduces the strict
original runtime on another machine. Replacing those absolute paths with new
paths alone would not resolve that limitation.

The frozen [full worker](full_worker.py) requires an exact Git checkout HEAD and
checks source/core blobs plus the original full-freeze file against that commit.
A source archive without Git history cannot satisfy that proof unchanged.
The preserved model loader also checks the exact native binary hash, the full
Python `sys.version` string and fixed numerical package versions. The original
[full scorer](full_audit_and_score.mjs) binds the original full freeze and runtime
receipts; it is not a validator for arbitrary replacement-runtime runs.

The current frozen Python identity is
`3.12.16 (main, Oct 26 2026, 14:08:45) [Clang 23.1.3 ]`.
The native binary SHA-256 is
`e31e3bbed69978328b80b1f2dc27589b3833153dcdf3c31388d4ee231b2ca243`.
Rebuilding the same native source elsewhere may produce a different binary,
including from compiler, linker, build-path or platform differences. The same
Python version number alone does not reproduce the full build identity.

The closure contains source/evidence identities and exact model/data pins. It
does not itself distribute a complete original runtime image or a portable
native binary package with its own installation and platform receipts. No
cross-machine strict-reproduction claim is supported by this closure alone.

## Two distinct execution contracts

| Contract | What must stay identical | What can be claimed |
|---|---|---|
| Existing strict frozen execution | Original published source/freeze, inputs, model files, selection, scorer and every runtime check enforced by the original worker | A run satisfying that existing frozen execution contract; its actual outcomes still need validation |
| Possible portable replay under a new recorded runtime | Original source, inputs, model files, selection, source budgets and original metric module; new wrapper/runtime identities recorded separately | The observed result on the newly recorded runtime; ranking/metric parity only if actually measured |

Matching all 525 ordered result lists and scores on a new runtime would establish
observed parity for those inputs. It would not prove identical logits, behavior
on other inputs, or identical performance. Reproducing aggregate scores alone
would not prove identical ranked outputs.

## Minimal separate extension

A small replay entry point and an offline validator can be added outside the
original closure. They must not rewrite the published freeze, its scripts or
its README, substitute a new runtime into the original record, or describe a
replacement-runtime run as the original strict execution.

The entry point would:

1. Restore the complete pinned Git source tree, verify the original parent
   freeze SHA and all scientific source pins, and keep this checkout read-only.
   The full Git tree is needed for installation; the 87-file scientific closure
   is not presented as a stand-alone installation bundle.
2. Restore data and models using the existing manifests' fixed revisions and
   verify every original length/hash before use. A missing or mismatched asset
   is a failure, not permission to substitute another model or data snapshot.
3. Create a private environment with the fixed numerical package versions and
   build the same native core source. Accept caller-supplied cache/output paths
   rather than the current session's absolute paths.
4. Write a new `portable-execution.json` recording the parent freeze and source
   commit, the replay entry/validator identities, actual Python build, native
   binary SHA, package identities, platform, CPU/runtime provider information
   and thread settings. Explicitly list runtime differences from the original.
   Record available wheel/build artifact hashes so equal version strings do
   not conceal a different numerical build.
5. Call the preserved `transfer_worker.query_once` with the unchanged selected
   policy and verified models. Preserve the original per-question fresh store,
   complete source text, semantic coverage, original coordinates, uniqueness
   checks and `min(10,max(0,N-1))` cap. No development feature cache is used.
6. Save all raw evidence and the new runtime receipt in a new output directory.
   Refuse to overwrite original trials or previous replay evidence.

A separate loader wrapper may validate the explicit new execution contract,
while reusing the original scientific model-loading and query code. It must not
provide a broad switch that disables source, model, data or scorer verification.
It must not pass a silently edited runtime document to the existing full worker
and then call that result an execution of the original freeze.

The new runner should receive only the question and ordered speaker/text
sessions for retrieval. Evaluator IDs, categories and gold remain offline.
There is no new candidate selection or hyperparameter tuning in a replay.

## Offline validation

The companion validator would import the exact unchanged official
`bench-metrics.ts` and verify:

- all 525 inputs, including 387 scoreable and 138 empty-gold examples;
- all 24,696 original messages, exact original coordinate-to-ID mappings,
  per-question isolation, output uniqueness and the source-count cap;
- original question/gold identity, with no denominator changes;
- the new run's complete ordered result lists against the archived complete
  frozen-policy run, as well as all official metric objects;
- the parent freeze, original source/model/input/scorer pins, the new wrapper
  code identities, and the actual newly recorded runtime.

Both successes and differences must be retained. Report changed rankings even
when aggregate scores tie. Do not select the most favorable replay, silently
change model batches to recover parity, or convert a runtime discrepancy into a
new score claim. Timing from a new machine is a separate observation, not a
controlled improvement over the archived shared-host execution.

## Main risks

CPU/ONNX Runtime kernel selection, numerical libraries and compilation details
can change small relevance-logit differences and therefore ordered ranks.
Pinning models and package version strings does not guarantee identical
floating-point behavior on every machine. A model filename containing a target
architecture is not sufficient evidence that all possible hosts behave alike.

Installation artifacts, offline availability and supported platforms also need
explicit handling. Strict reproduction of the original worker without changing
its runtime checks would require a separately published original runtime image
or native binary distribution, verified platform support and provenance
receipts. That is a different deliverable from a portable source rebuild.

No original runtime binding or scientific gate is weakened by this note. The
first full regression and its independent audit remain the immediate task.
