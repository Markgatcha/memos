"""Local, pinned, optional CPU cross-encoder ranking over exact excerpts."""
from pathlib import Path
import hashlib
import json
import os

class CrossEncoder:
    def __init__(self, root=None):
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer
        root=Path(root or os.getenv("MEMORY_BOOK_RERANK_MODEL") or Path(__file__).with_name("models"))
        self.np=np
        manifest=json.loads((root/"manifest.json").read_bytes())
        for name in ("rerank.onnx","tokenizer.json"):
            data=(root/name).read_bytes()
            if hashlib.sha256(data).hexdigest()!=manifest['files'][name]['sha256']:
                raise ValueError("model hash mismatch")
        options=ort.SessionOptions()
        options.intra_op_num_threads=2
        options.inter_op_num_threads=1
        self.s=ort.InferenceSession(str(root/"rerank.onnx"),sess_options=options,providers=['CPUExecutionProvider'])
        self.t=Tokenizer.from_file(str(root/'tokenizer.json'))
        self.t.enable_truncation(max_length=384,strategy="longest_first")
        self.t.enable_padding()

    def predict(self, query, passages):
        result=[]
        for i in range(0,len(passages),16):
            encoded=self.t.encode_batch([(query,p)for p in passages[i:i+16]])
            features={name:self.np.asarray([getattr(e,field)for e in encoded],dtype=self.np.int64)
                      for name,field in (("input_ids","ids"),("attention_mask","attention_mask"),("token_type_ids","type_ids"))}
            result.extend(self.s.run(None,features)[0].reshape(-1).tolist())
        return result
