# Sources, attribution and licenses

## LoCoMo

LoCoMo accompanies Maharana et al. (2024), *Evaluating Very Long-Term
Conversational Memory of LLM Agents*, from
[snap-research/locomo](https://github.com/snap-research/locomo).
Its retained Creative Commons Attribution–NonCommercial 4.0 International
license is in `licenses/LoCoMo-CC-BY-NC-4.0.txt`.

Reproduction fetches the unchanged data from MemOS commit
`aa01c7e9efddf81a2b0ab75747315ca7431a7ebc` and verifies the dataset SHA-256
`79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4`.
No full conversation or QA text is included in this package. Benchmark
receipts contain identifiers, original evidence annotations, metrics and
runtime measurements. The scorer and evidence annotations are unchanged.

## Local models

The two immutable model cards identify Apache-2.0 licensing:

- [Cross-encoder model card at revision 233902d](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2/blob/233902d25c440f23af6f7d6e94d2946bac0bee0a/README.md).
- [Multilingual semantic encoder model card at revision e8f8c21](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2/blob/e8f8c211226b894fcb81acc59f3b34ba3efd5f42/README.md).

See the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).
`models/manifest.json` and the unchanged freeze record exact source paths,
lengths and SHA-256 hashes. Model weights and tokenizers are fetched during
setup into a generated work directory and are not redistributed here. The
replay does not fine-tune either model or call a model service.

## Native core, experiment and scorer

The AI-Memory-Book native core at
`856775d4e0d7fde81fb7ccc922b9922dff2cdd7f` and frozen experiment at
`653dce2fc023fadbf422fb77e62c09f6017edc17` come from
[Afloat16/AI-Memory-Book](https://github.com/Afloat16/AI-Memory-Book).
The retained MIT notice is in `licenses/AI-Memory-Book-MIT.txt`.

The original scorer comes from
[Markgatcha/memos](https://github.com/Markgatcha/memos) at the same immutable
input commit. Its SHA-256 is
`b057679e1e1b1376605f3ee3dd01b4881f134869fc70c4534469680546581dd8`.
This receipt package does not alter the source projects' licenses.
