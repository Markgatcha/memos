"""Source/model/output/runtime receipt guards; no model loading or inference."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from replay import canonical, differences_from_parent, protect_output, require, sha, sha_bytes, verify_models

from prepare_freeze import verify_independent_binding

class PortableGuards(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.root=Path(self.temp.name)
    def tearDown(self):self.temp.cleanup()
    def models(self):
        base=self.root/'models';(base/'embedding').mkdir(parents=True);(base/'reranker').mkdir()
        rerank={};embedding=[]
        for name in ('rerank.onnx','tokenizer.json'):
            path=base/'reranker'/name;path.write_bytes(('original-'+name).encode())
            rerank[name]={'bytes':path.stat().st_size,'sha256':sha(path)}
        for name in ('model.onnx','tokenizer.json','tokenizer_config.json'):
            path=base/'embedding'/name;path.write_bytes(('original-'+name).encode())
            embedding.append({'path':name,'bytes':path.stat().st_size,'sha256':sha(path)})
        rm={'files':rerank};(base/'reranker/manifest.json').write_text(json.dumps(rm))
        return {'models':{'reranker':rm,'embedding':{'files':embedding}}},base
    def test_original_models_accepted(self):
        parent,base=self.models();verify_models(parent,base)
    def test_model_same_name_new_bytes_rejected(self):
        parent,base=self.models();(base/'embedding/model.onnx').write_bytes(b'changed')
        with self.assertRaises(ValueError):verify_models(parent,base)
    def test_unrelated_manifest_rejected(self):
        parent,base=self.models();(base/'reranker/manifest.json').write_text('{}')
        with self.assertRaises(ValueError):verify_models(parent,base)
    def test_output_cannot_enter_parent_tree(self):
        source=self.root/'source';source.mkdir()
        with self.assertRaises(ValueError):protect_output(source/'trial-4',(source,))
    def test_existing_replay_never_overwritten(self):
        out=self.root/'existing';out.mkdir()
        with self.assertRaises(ValueError):protect_output(out,())
    def test_output_cannot_replace_parent_container(self):
        source=self.root/'nested/source';source.mkdir(parents=True)
        with self.assertRaises(ValueError):protect_output(self.root/'nested',(source,))
    def test_new_runtime_disclosed_without_parent_overlay(self):
        parent={'runtime':{'python':'old-python','nativeBinarySha256':'old-native','platform':'old-platform','numpy':'2.4.3','onnxruntime':'1.24.3','tokenizers':'0.22.2'}}
        original=copy.deepcopy(parent)
        actual={'python':'new-python','nativeBinarySha256':'new-native','platform':'new-platform','numericVersions':{'numpy':'2.4.3','onnxruntime':'1.24.3','tokenizers':'0.22.2'}}
        differences=differences_from_parent(actual,parent)
        self.assertEqual(set(differences),{'python','nativeBinarySha256','platform'})
        self.assertEqual(parent,original)
    def independent_fixture(self):
        from replay import PARENT_COMMIT, PARENT_FREEZE_SHA256
        references=self.root/"references";references.mkdir()
        (references/"summary.json").write_bytes(b"original summary\n")
        fields={"started.json":"startedSha256","completion.json":"completionSha256","retrieval.jsonl":"rawSha256","audit.json":"originalAuditSha256","scored.json.gz":"scoredSha256"}
        trials=[]
        for number in (1,2,3):
            base=references/f"trial-{number}";base.mkdir()
            row={"trial":number,"sourceCommit":PARENT_COMMIT,"freezeSha256":PARENT_FREEZE_SHA256}
            for filename,field in fields.items():
                artifact=base/filename;artifact.write_bytes(f"original {number} {filename}".encode());row[field]=sha(artifact)
            trials.append(row)
        audit={"passed":True,"status":"PASS_FULL_THREE_TRIAL_AUDIT","completedTrials":3,
               "sourceCommit":PARENT_COMMIT,"fullFreezeSha256":PARENT_FREEZE_SHA256,"selectedCandidate":"fixed-policy",
               "independentAggregate":{"summarySha256":sha(references/"summary.json")},"trials":trials}
        parent={"developmentDecision":{"name":"fixed-policy"}}
        verify_independent_binding(audit,parent,references)
        return audit,parent,references
    def test_unrelated_passed_summary_is_rejected(self):
        audit,parent,references=self.independent_fixture()
        (references/"summary.json").write_bytes(b"other passed summary")
        with self.assertRaises(ValueError):verify_independent_binding(audit,parent,references)
    def test_unrelated_passed_trial_artifact_is_rejected(self):
        audit,parent,references=self.independent_fixture()
        (references/"trial-2/retrieval.jsonl").write_bytes(b"other original trial")
        with self.assertRaises(ValueError):verify_independent_binding(audit,parent,references)
    def test_canonical_file_manifest_has_stable_field_order(self):
        self.assertEqual(sha_bytes(canonical({'bytes':9,'path':'x'})),sha_bytes(canonical({'path':'x','bytes':9})))

if __name__=='__main__':unittest.main()
