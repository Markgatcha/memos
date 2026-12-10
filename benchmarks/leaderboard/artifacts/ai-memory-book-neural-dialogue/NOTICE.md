# Sources, attribution, and licenses

## LoCoMo

LoCoMo is the conversational-memory dataset associated with Maharana et al.
(2024), *Evaluating Very Long-Term Conversational Memory of LLM Agents*.
The source is [snap-research/locomo](https://github.com/snap-research/locomo).
The retained license is Creative Commons Attribution–NonCommercial 4.0
International; its complete text is in
[licenses/LoCoMo-CC-BY-NC-4.0.txt](licenses/LoCoMo-CC-BY-NC-4.0.txt).

The replay obtains the unchanged data from the pinned MemOS checkout and
verifies SHA-256 `79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4`.
This package contains no conversation or QA text from the dataset. Reports
contain only benchmark question identifiers, source evidence identifiers,
retrieval metrics, and runtime measurements. Evidence strings and annotations
are not corrected or rewritten.

## Local ranking model

The optional ranker uses
[cross-encoder/ms-marco-MiniLM-L6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2),
at immutable revision `233902d25c440f23af6f7d6e94d2946bac0bee0a`.
Its [pinned model card](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2/blob/233902d25c440f23af6f7d6e94d2946bac0bee0a/README.md)
identifies the Apache-2.0 license and MS MARCO passage-ranking training task.
See the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).

`models/manifest.json` records the exact source paths, byte lengths, and hashes
of the int8 ONNX model, tokenizer, and configuration. These assets are fetched
from that immutable revision during reproduction and verified before use.
Full model weights and benchmark data are not committed in this package.
No fine-tuning or model API calls are performed by the replay.

## Native core and scorer

The native AI-Memory-Book core is pinned to
`856775d4e0d7fde81fb7ccc922b9922dff2cdd7f`, version 0.13.0.
Its MIT license and copyright notice are preserved in
[licenses/AI-Memory-Book-MIT.txt](licenses/AI-Memory-Book-MIT.txt).

The original MemOS scorer and input checkout are pinned to
`aa01c7e9efddf81a2b0ab75747315ca7431a7ebc` from
[Markgatcha/memos](https://github.com/Markgatcha/memos).
The scorer is used without modification and its hash is checked by every
replay. This benchmark receipt does not change the upstream projects' licenses.
