"""Portable wrapper for the unchanged frozen replay and independent audit."""
import argparse
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--memos',required=True,type=pathlib.Path,help='Pinned MemOS checkout containing scripts/lib and scripts/dataset')
p.add_argument('--output',type=pathlib.Path,help='Fresh output directory, anywhere writable')
p.add_argument('--core',type=pathlib.Path,help='Optional already-built native AI-Memory-Book source checkout; otherwise use the installed package')
p.add_argument('--python',default=sys.executable,help='Python interpreter containing the required runtime')
p.add_argument('--node',default=shutil.which('node') or 'node')
p.add_argument('--route',choices=['neural','lexical'],default='neural')
p.add_argument('--verify-only',action='store_true',help='Verify frozen files, benchmark inputs, and runtime without running inference')
p.add_argument('--trials',type=int,default=1,help='Number of fresh full runs per route/control (default: 1)')
a=p.parse_args()
for attribute in ('python','node'):
    found=shutil.which(getattr(a,attribute))
    if not found:p.error(f'Executable not found: {getattr(a,attribute)}')
    setattr(a,attribute,os.path.abspath(found))
if a.trials<1:p.error('--trials must be positive')
bundle=pathlib.Path(__file__).resolve().parent
memos=a.memos.resolve();output=a.output.resolve() if a.output else None
if a.output and (a.output.exists() or a.output.is_symlink()):p.error('--output must not already exist')
if output:
    generated=bundle/'replay-work'
    if output==bundle or bundle.is_relative_to(output):p.error('--output aliases the source package')
    if output.is_relative_to(bundle) and not output.is_relative_to(generated):p.error('--output must not be inside reference artifacts')
    protected=[memos]+([a.core.resolve()] if a.core else [])
    if any(output==x or output.is_relative_to(x) or x.is_relative_to(output) for x in protected):p.error('--output aliases a source/input checkout')
if not output and not a.verify_only:p.error('--output is required for a full replay')
aggregate=(output.parent/(output.name+'-repeat-verification.json')) if output else None
if aggregate and a.trials>=3 and (aggregate.exists() or aggregate.is_symlink()):p.error('Choose an output name with a fresh aggregate path')
inputs={'scripts/dataset/locomo/data/locomo10.json':'79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4','scripts/lib/bench-metrics.ts':'b057679e1e1b1376605f3ee3dd01b4881f134869fc70c4534469680546581dd8'}
for name,expected in inputs.items():
    if hashlib.sha256((memos/name).read_bytes()).hexdigest()!=expected:raise RuntimeError(f'Benchmark input hash mismatch: {name}')
freeze=json.loads((bundle/('neural-freeze.json' if a.route=='neural' else 'lexical-freeze.json')).read_text())
for name,expected in freeze['files'].items():
    actual=hashlib.sha256((bundle/name).read_bytes()).hexdigest()
    if actual!=expected:raise RuntimeError(f'Frozen source/model hash mismatch: {name}')
env=os.environ.copy()
env.update(PYTHON=a.python,PYTHONOPTIMIZE='0',PYTHONDONTWRITEBYTECODE='1',MEMORY_BOOK_TEXT_BACKEND='native',TOKENIZERS_PARALLELISM='false',MEMORY_BOOK_RERANK_MODEL=str(bundle/'models'))
if a.core:
    core=a.core.resolve()
    if not (core/'src/memory_book').is_dir():p.error('--core must contain src/memory_book')
    env['PYTHONPATH']=str(core/'src')+(os.pathsep+env['PYTHONPATH'] if env.get('PYTHONPATH') else '')
probe='''import json,sqlite3,sys
import memory_book
from memory_book._text_backend import NATIVE
if memory_book.__version__!='0.13.0':raise RuntimeError('Unexpected native core version')
if NATIVE is None:raise RuntimeError('Build the native extension before replaying')
if sys.flags.optimize:raise RuntimeError('Frozen audits require an unoptimized Python runtime')
print(json.dumps({'python':sys.version.split()[0],'sqlite':sqlite3.sqlite_version,'memory_book':memory_book.__version__,'package':memory_book.__file__,'optimization':sys.flags.optimize}))
'''
runtime=json.loads(subprocess.check_output([a.python,'-c',probe],env=env,text=True))
if a.route=='neural':
    versions=json.loads(subprocess.check_output([a.python,'-c','import json,numpy,onnxruntime,tokenizers; print(json.dumps({"numpy":numpy.__version__,"onnxruntime":onnxruntime.__version__,"tokenizers":tokenizers.__version__}))'],env=env,text=True))
    expected={'numpy':'2.4.3','onnxruntime':'1.24.3','tokenizers':'0.22.2'}
    if versions!=expected:raise RuntimeError(f'Expected pinned model runtime {expected}; found {versions}')
    runtime.update(versions)
if a.verify_only:
    print(json.dumps({'route':a.route,'frozenFilesVerified':True,'benchmarkInputsVerified':True,'runtime':runtime},indent=2))
    raise SystemExit(0)
output.parent.mkdir(parents=True,exist_ok=True)
replay='neural_replay.mjs' if a.route=='neural' else 'replay.mjs'
audit='neural_independent_compare.py' if a.route=='neural' else 'independent_compare.py'
# The historical replay asserts identical ranks within a multi-trial invocation.
# Preserve its bytes and invoke each trial separately, retaining every result.
# Its exclusive mkdir rejects an existing single-trial destination.
if a.trials>1:
    output.mkdir(exist_ok=False)
    run_outputs=[output/f'run-{number}' for number in range(1,a.trials+1)]
else:run_outputs=[output]
for run_output in run_outputs:
    subprocess.run([a.node,str(bundle/replay),str(run_output),'1'],cwd=memos,env=env,check=True)
    # Preserve the frozen auditor byte-for-byte while satisfying its original
    # relative source layout in a temporary, automatically removed directory.
    with tempfile.TemporaryDirectory(prefix='audit-layout-',dir=run_output) as temporary:
        layout=pathlib.Path(temporary)
        (layout/'dialogue-r3').mkdir();(layout/'memos-exp').mkdir()
        shutil.copyfile(bundle/audit,layout/'dialogue-r3'/audit)
        (layout/'memos-exp/vendor').symlink_to(memos,target_is_directory=True)
        subprocess.run([a.python,str(layout/'dialogue-r3'/audit),str(run_output)],env=env,check=True)
if a.trials>=3:
    subprocess.run([a.python,str(bundle/'compare_repeats.py'),*[str(path) for path in run_outputs],'--variant','neural' if a.route=='neural' else 'context','--output',str(aggregate),'--expected-runs',str(a.trials)],env=env,check=True)
(output/'reproduction-invocation.json').write_text(json.dumps({'bundle':str(bundle),'memos':str(memos),'core':str(a.core.resolve()) if a.core else None,'route':a.route,'trials':a.trials,'runDirectories':[str(path) for path in run_outputs],'runtime':runtime,'freshInference':True,'freezeSourceFilesVerified':True},indent=2)+'\n')
