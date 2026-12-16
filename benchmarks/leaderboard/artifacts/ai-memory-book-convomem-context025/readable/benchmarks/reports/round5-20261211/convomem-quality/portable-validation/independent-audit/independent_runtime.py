from pathlib import Path
from datetime import datetime, timezone
import gzip, hashlib, importlib.metadata as metadata, json, os, platform, sqlite3, subprocess, sys
sys.dont_write_bytecode = True
BASE=Path('/workspace/scratch/16a01906cc3e')
ROOT=BASE/'AI-Memory-Book'
SOURCE=BASE/'r5-portable-source'
CACHE=BASE/'r5-convomem-inputs'
MODELS=BASE/'r5-models'
RUN=BASE/'r5-portable-run'
Q=ROOT/'benchmarks/reports/round5-20261211/convomem-quality'
PORT=Q/'portable'
PARENT='33b2dd402067dbedc42658830634a81fb6a18f99'
PARENT_TREE='6278c553f445905d5174b0561a669d03ddb94a94'
PUBLISHED='8916d41abbe2022cbfa9bc631e580a66fbb230b9'
PUBLISHED_TREE='223dc1788bf0bd74dbed3e55e3bd09f8e7f50fed'
checks=[]
def check(ok, name):
    if not ok: raise ValueError(name)
    checks.append({'name':name,'passed':True})
def digest(b):return hashlib.sha256(b).hexdigest()
def sha(p):return digest(Path(p).read_bytes())
def canon(v):return json.dumps(v,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()
def load(p):return json.loads(Path(p).read_bytes())
def git(root,*args):return subprocess.check_output(['git','-C',str(root),*args])
def pin(path, expected, n=None):
    b=Path(path).read_bytes()
    check(digest(b)==expected and (n is None or len(b)==n),'File pin '+str(path))
    return {'path':str(path),'bytes':len(b),'sha256':digest(b)}
freeze_path=Q/'full-freeze.json'; freeze_sha='5bb2a941570d6f6a914fc8b663205eebd62b43c501c1069d8350282bb201384c'
portable_path=PORT/'portable-freeze.json'; portable_sha='39b2c2309188dc437617f9ea34c637e6674ed1b69d98240e22ee37ca16672f6e'
pin(freeze_path,freeze_sha); pin(portable_path,portable_sha)
parent=load(freeze_path); manifest=load(portable_path)
execution=load(RUN/'portable-execution.json')
check(execution['parentSourceCommit']==PARENT and execution['portableSourceCommit']==PUBLISHED,'Separate parent and wrapper commit identities')
check(execution['parentFreezeSha256']==freeze_sha and execution['portableFreezeSha256']==portable_sha,'Execution freeze identities')
check(execution['strictParentRuntimeExecution'] is False,'Portable receipt explicitly rejects strict parent runtime identity')
check(execution['selection']==parent['selection']==manifest['selection'],'Fixed scientific selection')
check(execution['models']==parent['models'],'Fixed scientific model manifest')
check(execution['wrapperHashes']==manifest['wrapperHashes'],'Fixed five wrapper pins')
check(git(ROOT,'rev-parse',PUBLISHED+'^{tree}').decode().strip()==PUBLISHED_TREE,'Published wrapper exact tree')
commit_header=git(ROOT,'cat-file','-p',PUBLISHED).decode().split('\n\n',1)[0]
check([line[7:] for line in commit_header.splitlines() if line.startswith('parent ')]==[PARENT],'Published commit raw header directly names the parent scientific source, including in a shallow checkout')
check(git(SOURCE,'rev-parse','HEAD').decode().strip()==PARENT,'Clean parent source HEAD')
check(git(SOURCE,'rev-parse','HEAD^{tree}').decode().strip()==PARENT_TREE,'Clean parent source exact tree')
check(not git(SOURCE,'diff','--name-only','HEAD','--').strip(),'Parent source tracked files unchanged')
check(not git(SOURCE,'ls-files','--others','--exclude-standard').strip(),'Parent source has no unexpected untracked source')
wrapper_pins=[]
for rel,expected in manifest['wrapperHashes'].items():
    p=PORT/rel; wrapper_pins.append(pin(p,expected))
    check(digest(git(ROOT,'show',PUBLISHED+':'+str(p.relative_to(ROOT))))==expected,'Published wrapper blob '+rel)
check(digest(git(ROOT,'show',PUBLISHED+':'+str(portable_path.relative_to(ROOT))))==portable_sha,'Published portable freeze blob')
closure_path=Q/'publication-closure.json'
pin(closure_path,'ebfb62a47b15d5719b251562822578e38e3ada0bd44910a4a682546808dfb187')
closure=load(closure_path)
check(len(closure['files'])==87 and len({p['path'] for p in closure['files']})==87,'Original 87-file closure population')
for row in closure['files']:
    rel=row['path']; expected=row['sha256']
    pin(ROOT/rel,expected,row['bytes']); pin(SOURCE/rel,expected,row['bytes'])
    check(digest(git(ROOT,'show',PARENT+':'+rel))==expected,'Original published closure blob '+rel)
    check(digest(git(ROOT,'show',PUBLISHED+':'+rel))==expected,'New publication retained closure blob '+rel)
stable_audit_pins={
'convomem-quality-independent-audit.json':('9c1cce6abb99bc2ac3cdcaf6e6bd61a3ea97cc011ea2447652d732de6c42af05',44667),
'convomem-quality-full-preexecution-audit.json':('16920c1d6de170d4a08f7ddc63772ea85dad8a319a60869e28696f34ef3c56c7',30693),
'convomem-quality-full-independent-audit.json':('b983f2962dc16f8382c17333ffa3dd3d85c72d9fc3d92b47106c61f175129c6e',78281),
'convomem-quality-portable-code-audit.json':('b2da2801a2b1dc90ee3ee19e36bb2a2be051991aece6d4a5923f6adbb73e87bd',10970)}
stable_audits=[]
for name,(expected,n) in stable_audit_pins.items():
    p=Q.parent/name; stable_audits.append(pin(p,expected,n))
    check(digest(git(ROOT,'show',PUBLISHED+':'+str(p.relative_to(ROOT))))==expected,'Published immutable audit '+name)
reference_pins=[]
check(manifest['referenceTrials']==[1,2,3] and len(manifest['referenceFiles'])==16,'Exactly all three original reference trials and summary')
for rel,p in manifest['referenceFiles'].items():
    f=Q/'full-regression'/rel; reference_pins.append(pin(f,p['sha256'],p['bytes']))
    check(digest(git(ROOT,'show',PUBLISHED+':'+str(f.relative_to(ROOT))))==p['sha256'],'Published original trial evidence '+rel)
for name,key in [('source-only.json','sourceOnly'),('evaluation-only.json','evaluationOnly')]:
    pin(CACHE/name,parent['inputs'][key]['sha256'])
check(execution['sourceOnlySha256']==sha(CACHE/'source-only.json'),'Execution binds complete source-only population')
pin(CACHE/'source-manifest.json',parent['inputs']['sourceManifestSha256'])
for rel,p in load(CACHE/'source-manifest.json')['officialFiles'].items():pin(CACHE/'official'/rel,p['sha256'],p['bytes'])
model_pins=[]
check(load(MODELS/'reranker/manifest.json')==parent['models']['reranker'],'Model manifest parity')
for name,p in parent['models']['reranker']['files'].items():model_pins.append(pin(MODELS/'reranker'/name,p['sha256'],p['bytes']))
for p in parent['models']['embedding']['files']:model_pins.append(pin(MODELS/'embedding'/p['path'],p['sha256'],p['bytes']))
check(len(model_pins)==5,'All five actual model files rehashed')
import memory_book
from memory_book._text_backend import NATIVE
import onnxruntime as ort
check(NATIVE is not None,'Native extension actually imported')
core=Path(memory_book.__file__).resolve().parent; native=Path(NATIVE.__file__).resolve()
check(core==SOURCE/'src/memory_book','Installed editable core points to separately built clean parent checkout')
check(Path(sys.prefix)==BASE/'r5-portable-env','Independent runtime audit executed inside actual new private environment')
for rel,expected in parent['coreSourceHashes'].items():pin(core/rel,expected)
package_names=['numpy','onnxruntime','tokenizers','tiktoken','ai-memory-book']
files={}; identities={}
for name in package_names:
    dist=metadata.distribution(name); rows=[]
    for rel in sorted(dist.files or [],key=str):
        if str(rel).endswith(('.pyc','.pyo')):continue
        f=Path(dist.locate_file(rel))
        if f.is_file():
            raw=f.read_bytes();rows.append({'path':str(rel),'bytes':len(raw),'sha256':digest(raw)})
    check(bool(rows),'Actual installed distribution has enumerated bytes '+name)
    files[name]=rows
    identities[name]={'version':dist.version,'files':len(rows),'bytes':sum(r['bytes'] for r in rows),'installedFilesSha256':digest(canon(rows))}
pin(RUN/'runtime-files.json.gz',execution['runtimeFilesSha256'])
check(json.loads(gzip.decompress((RUN/'runtime-files.json.gz').read_bytes()))==files,'All actual installed package file paths, lengths and hashes equal recorded runtime manifest')
check(identities==execution['actualRuntime']['packageFingerprints'],'All package fingerprint summaries independently match')
check(sum(len(v) for v in files.values())==1300,'Exactly 1300 installed package files independently rehashed')
check(sum(v['bytes'] for v in identities.values())==120165761,'Exactly 120165761 installed package bytes independently rehashed')
cpu={'machine':platform.machine(),'processor':platform.processor(),'logicalCpuCount':os.cpu_count()}
if hasattr(os,'sched_getaffinity'):cpu['affinity']=sorted(os.sched_getaffinity(0))
if Path('/proc/cpuinfo').is_file():
    first=Path('/proc/cpuinfo').read_text().split('\n\n',1)[0]
    cpu['firstProcessor']={k.strip():v.strip() for line in first.splitlines() if ':' in line for k,v in [line.split(':',1)] if k.strip() in ('vendor_id','cpu family','model','model name','stepping','microcode','flags')}
if Path('/sys/fs/cgroup/cpu.max').is_file():cpu['cgroupCpuMax']=Path('/sys/fs/cgroup/cpu.max').read_text().strip()
actual={'python':sys.version,'pythonExecutableSha256':sha(Path(sys.executable).resolve()),'pythonImplementation':platform.python_implementation(),'pythonCacheTag':sys.implementation.cache_tag,'nativeBinarySha256':sha(native),'platform':platform.platform(),'cpu':cpu,'sqliteVersion':sqlite3.sqlite_version,'numericVersions':{name:metadata.version(name) for name in ['numpy','onnxruntime','tokenizers']},'packageFingerprints':identities,'onnxBuildInfo':ort.get_build_info(),'availableProviders':ort.get_available_providers()}
check(actual==execution['actualRuntime'],'Actual independently captured full runtime matches execution receipt')
check(execution['runtimeLocations']=={'pythonExecutable':str(Path(sys.executable).resolve()),'nativeBinary':str(native)},'Actual executable and native binary locations match receipt')
for name,version in actual['numericVersions'].items():check(version==parent['runtime'][name],'Original numerical package version '+name)
check(metadata.version('tiktoken')=='0.12.0','Original benchmark tokenizer version')
comparable={'python':actual['python'],'nativeBinarySha256':actual['nativeBinarySha256'],'platform':actual['platform'],**actual['numericVersions']}
differences={k:{'parent':parent['runtime'].get(k),'actual':v} for k,v in comparable.items() if parent['runtime'].get(k)!=v}
check(differences==execution['runtimeDifferencesFromParent'],'Runtime differences disclosed exactly for comparable parent fields')
check(set(differences)=={'nativeBinarySha256'},'Only native binary differs among originally recorded comparable fields')
settings=execution['onnxSessionSettings']
for name,threads in [('reranker',(2,1)),('embedding',(1,1))]:
    s=settings[name]
    check(s['providers']==['CPUExecutionProvider'] and (s['intraOpThreads'],s['interOpThreads'])==threads,'Actual recorded CPU model session settings '+name)
code_path=Path(__file__)
result={'passed':True,'checkedAt':datetime.now(timezone.utc).isoformat(),'method':'Independent stdlib/importlib.metadata audit; reads and hashes installed bytes in the actual new private environment; imports core and onnxruntime but creates no model session and calls no retrieval query.','auditCodeSha256':sha(code_path),'executionId':execution['executionId'],'portableExecutionSha256':sha(RUN/'portable-execution.json'),'runtimeFilesSha256':sha(RUN/'runtime-files.json.gz'),'modelInferenceCalls':0,'sourceQueriesExecuted':0,'sourceCommit':PARENT,'sourceTree':PARENT_TREE,'portableSourceCommit':PUBLISHED,'portableSourceTree':PUBLISHED_TREE,'fullFreezeSha256':freeze_sha,'portableFreezeSha256':portable_sha,'originalClosureFilesVerified':len(closure['files']),'wrapperFilesVerified':len(wrapper_pins),'referenceFilesVerified':len(reference_pins),'installedCoreSourceFilesVerified':len(parent['coreSourceHashes']),'modelFilesVerified':len(model_pins),'installedPackageFilesRehashed':sum(len(v) for v in files.values()),'installedPackageBytesRehashed':sum(v['bytes'] for v in identities.values()),'actualPrivateEnvironment':str(Path(sys.prefix)),'actualCoreSource':str(core),'actualRuntime':actual,'runtimeDifferencesFromParent':differences,'preservedAuditFiles':stable_audits,'modelFiles':model_pins,'wrapperFiles':wrapper_pins,'referenceFiles':reference_pins,'checks':checks,'checkCount':len(checks),'limitations':['Distribution file manifest excludes .pyc/.pyo and describes the five enumerated installed distributions, not every system library or external build artifact.','Editable distribution metadata is supplemented by the independently hashed 32 actual core sources and imported native extension.','Parent runtime did not record every new runtime field; only fields present in the original receipt are comparable.','This is the same execution host with a separately built environment; it is not cross-host validation.']}
print(json.dumps(result,indent=2,ensure_ascii=False))
