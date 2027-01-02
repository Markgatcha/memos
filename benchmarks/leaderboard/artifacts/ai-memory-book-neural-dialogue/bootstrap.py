"""Build an isolated pinned runtime and run the frozen three-trial replay."""
import argparse
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
import urllib.request
import tempfile

CORE_REPOSITORY='https://github.com/Afloat16/AI-Memory-Book.git'
CORE_COMMIT='856775d4e0d7fde81fb7ccc922b9922dff2cdd7f'
MEMOS_REPOSITORY='https://github.com/Markgatcha/memos.git'
MEMOS_COMMIT='aa01c7e9efddf81a2b0ab75747315ca7431a7ebc'
REQUIREMENTS=['onnxruntime==1.24.3','tokenizers==0.22.2','numpy==2.4.3']

def run(*command,**kwargs):
    subprocess.run(list(command),check=True,**kwargs)

def checkout(path,url,commit,sparse,cone=True):
    if path.exists() and any(path.iterdir()):
        actual=subprocess.check_output(['git','-C',str(path),'rev-parse','HEAD'],text=True).strip()
        if actual!=commit:raise RuntimeError(f'Existing checkout has a different commit: {path}')
        run('git','-C',str(path),'diff','--quiet')
        run('git','-C',str(path),'diff','--cached','--quiet')
        return
    path.mkdir(parents=True,exist_ok=True)
    run('git','init','-q',str(path))
    run('git','-C',str(path),'remote','add','origin',url)
    mode='--cone' if cone else '--no-cone'
    run('git','-C',str(path),'sparse-checkout','init',mode)
    run('git','-C',str(path),'sparse-checkout','set',mode,*sparse)
    run('git','-C',str(path),'fetch','--depth','1','--filter=blob:none','--no-tags','origin',commit)
    run('git','-C',str(path),'checkout','--detach','FETCH_HEAD')
    actual=subprocess.check_output(['git','-C',str(path),'rev-parse','HEAD'],text=True).strip()
    if actual!=commit:raise RuntimeError('Checkout pin mismatch')

def model_files(bundle):
    manifest=json.loads((bundle/'models/manifest.json').read_text())
    for name,entry in manifest['files'].items():
        target=bundle/'models'/name
        if target.exists():
            if hashlib.sha256(target.read_bytes()).hexdigest()!=entry['sha256']:
                raise RuntimeError(f'Existing model file fails the frozen hash: {target}')
            continue
        url=f"https://huggingface.co/{manifest['repository']}/resolve/{manifest['revision']}/{entry['source']}"
        descriptor,temporary_name=tempfile.mkstemp(dir=target.parent,prefix=name+'.',suffix='.download')
        temporary=pathlib.Path(temporary_name)
        request=urllib.request.Request(url,headers={'User-Agent':'AI-Memory-Book-frozen-replay'})
        digest=hashlib.sha256();size=0
        try:
            with urllib.request.urlopen(request,timeout=60) as response,os.fdopen(descriptor,'wb') as output:
                descriptor=None
                while chunk:=response.read(1024*1024):
                    output.write(chunk);digest.update(chunk);size+=len(chunk)
            if digest.hexdigest()!=entry['sha256'] or size!=entry['bytes']:
                raise RuntimeError(f'Download fails the immutable model hash: {name}')
            temporary.replace(target)
        finally:
            if descriptor is not None:os.close(descriptor)
            temporary.unlink(missing_ok=True)

p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--work-dir',type=pathlib.Path,help='Generated checkouts and venv; default: replay-work beside this script')
p.add_argument('--output',type=pathlib.Path,help='Fresh result directory; default: WORK/results')
p.add_argument('--trials',type=int,default=3,help='Fresh complete trials; default: 3')
p.add_argument('--route',choices=['neural','lexical'],default='neural')
p.add_argument('--verify-only',action='store_true',help='Prepare pinned inputs and verify runtime without inference')
a=p.parse_args()
if sys.version_info[:2]!=(3,12):p.error('Use Python 3.12; set PYTHON312 to its executable')
if a.trials<1:p.error('--trials must be positive')
for program in ('git','node'):
    if not shutil.which(program):p.error(f'{program} is required')
node_version=subprocess.check_output(['node','--version'],text=True).strip()
if int(node_version.lstrip('v').split('.')[0])<24:p.error('Node.js 24 or newer is required')
bundle=pathlib.Path(__file__).resolve().parent
work=(a.work_dir or bundle/'replay-work').resolve()
output=(a.output or work/'results').resolve()
if (output.exists() or output.is_symlink()) and not a.verify_only:p.error('Choose a fresh --output directory')
generated=bundle/'replay-work'
for path,label in [(work,'work-dir'),(output,'output')]:
    if path==bundle or bundle.is_relative_to(path):p.error(f'--{label} aliases source artifacts')
    if path.is_relative_to(bundle) and not path.is_relative_to(generated):p.error(f'--{label} must not be inside reference artifacts')
if output==work or any(output==work/x or output.is_relative_to(work/x) for x in ['core','memos','venv']):p.error('--output aliases runtime/input directories')
freeze=json.loads((bundle/('neural-freeze.json' if a.route=='neural' else 'lexical-freeze.json')).read_text())
for name,digest in freeze['files'].items():
    if name.startswith('models/') and name!='models/manifest.json':continue
    if hashlib.sha256((bundle/name).read_bytes()).hexdigest()!=digest:
        raise RuntimeError(f'Frozen code hash mismatch before setup: {name}')
state={'core_commit':CORE_COMMIT,'memos_commit':MEMOS_COMMIT}
marker=work/'bootstrap-state.json'
if work.exists() and any(work.iterdir()) and not marker.is_file():p.error('Nonempty --work-dir has no bootstrap ownership record')
if marker.exists() and json.loads(marker.read_text())!=state:p.error('Existing bootstrap work uses different pins')
work.mkdir(parents=True,exist_ok=True)
if not marker.exists():
    with marker.open('x') as f:json.dump(state,f,indent=2)
lock=work/'bootstrap.lock'
try:lock.mkdir()
except FileExistsError:raise RuntimeError('Another bootstrap may be using this work directory')
try:
    core=work/'core';memos=work/'memos'
    checkout(core,CORE_REPOSITORY,CORE_COMMIT,['src'])
    checkout(memos,MEMOS_REPOSITORY,MEMOS_COMMIT,['/scripts/lib/bench-metrics.ts','/scripts/dataset/locomo/data/locomo10.json','/scripts/dataset/locomo/LICENSE.txt'],cone=False)
    venv=work/'venv'
    if not (venv/'bin/python').exists():run(sys.executable,'-m','venv',str(venv))
    python=str(venv/'bin/python')
    env=os.environ.copy()
    env.pop('PYTHONPATH',None)
    env.pop('PYTHONHOME',None)
    env.setdefault('CC','cc')
    env['MEMORY_BOOK_BUILD_NATIVE']='1'
    env['PYTHONDONTWRITEBYTECODE']='1'
    env['PYTHONOPTIMIZE']='0'
    env['PIP_CACHE_DIR']=str(work/'pip-cache')
    env['TMPDIR']=str(work/'temporary')
    (work/'temporary').mkdir(exist_ok=True)
    version=subprocess.check_output([python,'-c','import sys; print(str(sys.version_info.major)+"."+str(sys.version_info.minor))'],env=env,text=True).strip()
    if version!='3.12':raise RuntimeError('The existing venv is not Python 3.12; choose a new --work-dir')
    # Installing from the pinned core builds its native extension; no fallback is accepted.
    run(python,'-m','pip','install',str(core),*REQUIREMENTS,env=env)
    if a.route=='neural':model_files(bundle)
    command=[python,str(bundle/'reproduce.py'),'--memos',str(memos),'--route',a.route,'--trials',str(a.trials)]
    if a.verify_only:command.append('--verify-only')
    else:command.extend(['--output',str(output)])
    run(*command,env=env)
finally:
    lock.rmdir()
