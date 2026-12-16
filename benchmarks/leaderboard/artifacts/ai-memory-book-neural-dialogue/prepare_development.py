"""Create the protocol's development slice from the pinned upstream dataset."""
import hashlib,json,pathlib
p=pathlib.Path(__file__).resolve().parent
source=p.parent/'memos-exp/vendor/scripts/dataset/locomo/data/locomo10.json'
raw=source.read_bytes()
assert hashlib.sha256(raw).hexdigest()=='79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4'
(p/'development01.json').write_text(json.dumps(json.loads(raw)[:2],ensure_ascii=False))
