# Attribution and artifact scope

## Dataset

The source benchmark is **Salesforce/ConvoMem**, pinned to revision
`e3e9b39115b02346824c70d349350de738f8be41`. Its dataset card specifies
**Creative Commons Attribution-NonCommercial 4.0 International**.

- Dataset: https://huggingface.co/datasets/Salesforce/ConvoMem
- Pinned card: https://huggingface.co/datasets/Salesforce/ConvoMem/blob/e3e9b39115b02346824c70d349350de738f8be41/README.md
- License text: [CC-BY-NC-4.0.txt](licenses/CC-BY-NC-4.0.txt)

The six raw conversation files are downloaded and hash-verified in an external
work directory. They are not vendored. The archived scored results contain
benchmark questions, source IDs and evaluation information derived from that
dataset. They remain subject to the dataset license. The replay preserves
original source order and text; metadata is separated from the inference
payload, and original coordinates are reconstructed by the offline evaluator.

## Code and scoring

AI-Memory-Book core 0.13.0 is pinned to
`856775d4e0d7fde81fb7ccc922b9922dff2cdd7f`; experiment source is pinned to
`7f0c51499cdb6cac509150d5272edbd6a1effa75`. Its MIT license is preserved at
[AI-Memory-Book-MIT.txt](licenses/AI-Memory-Book-MIT.txt).

The MemOS official metric, input/reference helpers and historical result are
pinned to `Markgatcha/memos@aa01c7e9efddf81a2b0ab75747315ca7431a7ebc`.
The input manifest binds its MIT license alongside the exact official files.
The repository's MIT license applies to the new portable setup and audit code.
Frozen scientific workers/scorers are fetched at the immutable source pin and
copied byte-for-byte into separate execution or audit mirrors.

Two setup utility files are reused from sibling
`ai-memory-book-hybrid-dialogue`, published at immutable MemOS commit
`3a6d21097fe7303fe6506f910199a19c5eddb61a`. Their exact bytes are checked before
import; see `HELPERS` in `convomem_support.py`.

## Models

No model weights are included. The hybrid downloads and checks five files:

| Model | Immutable revision | Declared license |
|---|---|---|
| `cross-encoder/ms-marco-MiniLM-L6-v2` | `233902d25c440f23af6f7d6e94d2946bac0bee0a` | Apache-2.0 |
| `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` | `e8f8c211226b894fcb81acc59f3b34ba3efd5f42` | Apache-2.0 |

Repository URLs, filenames, sizes and SHA-256 identities are preserved in
`freezes/hybrid-original.json` and the original model download receipt.
The frozen hybrid uses local CPU inference and makes no paid model API calls.

The original freezes and archived receipts are unchanged. Separately generated
local execution freezes identify the actually loaded binary on a new machine;
they are not replacements for the historical experiment record.
