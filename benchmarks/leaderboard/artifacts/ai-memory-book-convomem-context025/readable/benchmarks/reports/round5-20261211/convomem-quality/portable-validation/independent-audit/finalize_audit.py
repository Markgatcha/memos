from pathlib import Path
from datetime import datetime, timezone
import hashlib, json

BASE = Path('/workspace/scratch/16a01906cc3e')
ROOT = BASE / 'AI-Memory-Book'
REPORT = ROOT / 'benchmarks/reports/round5-20261211'
QUALITY = REPORT / 'convomem-quality'
AUDIT = QUALITY / 'portable-validation/independent-audit'
ARCHIVE = QUALITY / 'portable-validation/run-1'
ORIGINAL = BASE / 'r5-portable-run'
FINAL = REPORT / 'convomem-quality-portable-result-audit.json'
checks = []

def check(ok, name):
    if not ok:
        raise ValueError(name)
    checks.append({'name': name, 'passed': True})

def load(path):
    return json.loads(path.read_bytes())

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def pin(path):
    return {'path': str(path.relative_to(ROOT)), 'bytes': path.stat().st_size, 'sha256': digest(path)}

def write_new(path, value):
    with path.open('x') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write('\n')

check(not FINAL.exists(), 'Final audit is a new evidence file')
runtime = load(AUDIT / 'runtime-independent.json')
result = load(AUDIT / 'result-independent.json')
for name, data, run_name, script_name in [
    ('runtime-independent.json', runtime, 'runtime-independent-run-final.json', 'independent_runtime.py'),
    ('result-independent.json', result, 'result-independent-run.json', 'independent_result.mjs'),
]:
    receipt = load(AUDIT / run_name)
    check(data['passed'] is True, 'Independent component passed: ' + name)
    check(receipt['exitCode'] == 0 and receipt['stderr'] == '', 'Actual independent process completed successfully: ' + run_name)
    check(receipt['stdoutSha256'] == digest(AUDIT / name), 'Original captured stdout bytes retained: ' + name)
    check(receipt['auditScriptSha256'] == data['auditCodeSha256'] == digest(AUDIT / script_name), 'Executed audit source identity retained: ' + script_name)
    check(data['modelInferenceCalls'] == data['sourceQueriesExecuted'] == 0, 'Independent component performs no model inference or retrieval: ' + name)
check(all(row['passed'] for row in runtime['checks']), 'All independent runtime invariants passed')
check(runtime['checkCount'] == len(runtime['checks']) == 487, 'Runtime invariant count retained')
check(result['checkCount'] == 88278 and result['checksSummary']['allPassed'], 'Result invariant count retained')
check(runtime['executionId'] == result['executionId'] == 'a8781e7f-5fd4-4787-9751-834b1139bca1', 'Both components bind the one complete portable execution')
check(result['portableReplayCountAudited'] == 1 and result['originalFrozenTrialCount'] == 3 and result['countsTowardOriginalFrozenTrials'] is False, 'Portable replay is separate from exactly three original trials')
check(result['allThreeOrderedRankingParity'] and result['allThreeOfficialQualityParity'], 'All original trials have complete ranking and quality parity')
check(result['completePortableScoredObjectEqual'] and result['completePortableValidatorAuditEqual'], 'Entire scored and validator objects independently reproduced')
check(result['actualRuntime'] == runtime['actualRuntime'], 'Runtime evidence is shared by the independent result audit')
check(result['sourcePopulation']['inputQuestions'] == 525 and result['sourcePopulation']['scoreableQuestions'] == 387 and result['sourcePopulation']['emptyEvidenceQuestions'] == 138 and result['sourcePopulation']['sourceMessages'] == 24696, 'Original complete evaluation and source population retained')
for row in runtime['preservedAuditFiles'] + runtime['wrapperFiles'] + runtime['referenceFiles']:
    path = Path(row['path'])
    check(path.stat().st_size == row['bytes'] and digest(path) == row['sha256'], 'Previously audited source/reference bytes still unchanged: ' + str(path.relative_to(ROOT)))
for row in result['outputFiles']:
    path = Path(row['path'])
    check(path.stat().st_size == row['bytes'] and digest(path) == row['sha256'], 'Completed portable output still matches independent audit: ' + path.name)

manifest_path = ARCHIVE / 'ARCHIVE-MANIFEST.json'
manifest = load(manifest_path)
check(digest(manifest_path) == 'ac4087f2c48207bb880de18fbe626eaff06f08bf135e4f224d2784d0c7f08ef3', 'Archive manifest identity retained')
check(manifest['executionId'] == result['executionId'], 'Archive describes the same portable execution')
check(len(manifest['files']) == 8 and len({row['name'] for row in manifest['files']}) == 8, 'Exactly eight original output files are archived')
check({path.name for path in ARCHIVE.iterdir() if path.is_file()} == {row['name'] for row in manifest['files']} | {'ARCHIVE-MANIFEST.json'}, 'Archive has no missing or unexpected output files')
archive_files = []
for row in manifest['files']:
    source, archived = ORIGINAL / row['name'], ARCHIVE / row['name']
    check(source.read_bytes() == archived.read_bytes(), 'Actual source and archive bytes identical: ' + row['name'])
    check(archived.stat().st_size == row['bytes'] and digest(archived) == row['sha256'], 'Archived output length and SHA-256 match manifest: ' + row['name'])
    archive_files.append(pin(archived))
check(sum(row['bytes'] for row in archive_files) == 258353, 'All 258353 portable-output bytes are archived unchanged')
for name in ['execution-tool-result.json', 'validator-tool-result.json']:
    check(load(ARCHIVE / name)['result']['exit_code'] == 0, 'Actual recorded process exit code is zero: ' + name)
failed = load(AUDIT / 'runtime-independent-run.json')
check(failed['exitCode'] == 1 and "8916d41abbe2022cbfa9bc631e580a66fbb230b9^" in failed['stderr'], 'Initial shallow-history checker failure is retained')
check(failed['stdoutSha256'] == digest(AUDIT / 'runtime-independent-failed-stdout.txt'), 'Initial failed stdout bytes are preserved')
check("PUBLISHED+'^'" in (AUDIT / "independent_runtime-initial.py").read_text(), "Initial checker snapshot retains the shallow-history lookup")
check("'cat-file','-p',PUBLISHED" in (AUDIT / 'independent_runtime.py').read_text(), 'Final checker validates the original commit header parent directly')

archive_report = {
    'passed': True,
    'status': 'PASS_BYTE_IDENTICAL_PORTABLE_ARCHIVE',
    'checkedAt': datetime.now(timezone.utc).isoformat(),
    'executionId': result['executionId'],
    'archiveManifest': pin(manifest_path),
    'fileCount': len(archive_files),
    'totalBytes': sum(row['bytes'] for row in archive_files),
    'allOriginalBytesAndHashesEqual': True,
    'files': archive_files,
    'modelInferenceCalls': 0,
    'sourceQueriesExecuted': 0,
    'auditCodeSha256': digest(Path(__file__)),
    'checks': checks,
    'checkCount': len(checks),
}
write_new(AUDIT / 'archive-independent.json', archive_report)

evidence_names = [
    'independent_runtime-initial.py', 'independent_runtime.py', 'independent_result.mjs',
    'finalize_audit.py', 'finalize_audit-initial.py', 'archive-independent-run.json', 'runtime-independent-failed-stdout.txt', 'runtime-independent-run.json',
    'runtime-independent-run-final.json', 'runtime-independent.json', 'result-independent-run.json',
    'result-independent.json', 'archive-independent.json',
]
final = {
    'status': 'PASS_INDEPENDENT_PORTABLE_PARITY_AUDIT',
    'passed': True,
    'checkedAt': datetime.now(timezone.utc).isoformat(),
    'scope': 'Independent runtime, original-metric, entire-object, all-three-ranking and lossless-archive audit of one complete separately rebuilt-runtime replay.',
    'parentSourceCommit': runtime['sourceCommit'],
    'parentSourceTree': runtime['sourceTree'],
    'portableSourceCommit': runtime['portableSourceCommit'],
    'portableSourceTree': runtime['portableSourceTree'],
    'parentFreezeSha256': runtime['fullFreezeSha256'],
    'portableFreezeSha256': runtime['portableFreezeSha256'],
    'executionId': result['executionId'],
    'portableExecutionSha256': runtime['portableExecutionSha256'],
    'runtimeFilesSha256': runtime['runtimeFilesSha256'],
    'countsTowardOriginalFrozenTrials': False,
    'originalFrozenTrialCount': 3,
    'completedTrials': 3,
    'portableReplayCountAudited': 1,
    'inputQuestions': 525,
    'scoreableQuestions': 387,
    'emptyEvidenceQuestions': 138,
    'sourceMessages': 24696,
    'sourcePopulation': result['sourcePopulation'],
    'orderedRankingParityAcrossAllThree': True,
    'officialQualityParityAcrossAllThree': True,
    'completePortableScoredObjectEqual': True,
    'completePortableValidatorAuditEqual': True,
    'comparisons': result['comparisons'],
    'detailedComparisons': result['detailedComparisons'],
    'metrics': result['metrics'],
    'previousHybridFirstFiveDiagnostic': result['previousHybridFirstFiveDiagnostic'],
    'runtimeVerification': {key: runtime[key] for key in [
        'originalClosureFilesVerified', 'wrapperFilesVerified', 'referenceFilesVerified',
        'installedCoreSourceFilesVerified', 'modelFilesVerified', 'installedPackageFilesRehashed',
        'installedPackageBytesRehashed', 'actualPrivateEnvironment', 'actualCoreSource',
        'actualRuntime', 'runtimeDifferencesFromParent',
    ]},
    'executionObservations': result['executionObservations'],
    'officialMetric': result['officialMetric'],
    'nodeRuntime': result['nodeRuntime'],
    'archiveVerification': {key: archive_report[key] for key in ['status', 'fileCount', 'totalBytes', 'allOriginalBytesAndHashesEqual', 'archiveManifest', 'files']},
    'independentCheckCounts': {'runtime': runtime['checkCount'], 'result': result['checkCount'], 'archiveAndEvidenceClosure': len(checks)},
    'allIndependentChecksPassed': True,
    'auditEvidenceFiles': [pin(AUDIT / name) for name in evidence_names],
    'preservedPriorAuditFiles': runtime['preservedAuditFiles'],
    'retainedAuditFailure': {
        'scope': 'First read-only independent runtime audit, before any model session or retrieval call.',
        'exitCode': failed['exitCode'],
        'reason': 'A shallow Git boundary prevents rev-parse of 8916d41^ although the immutable commit object contains its parent header.',
        'correction': 'Read the original commit object with git cat-file -p and verify its sole parent equals scientific source 33b2dd4. No experiment code, freeze, output, configuration or runtime was changed.',
        'originalFailureReceipt': pin(AUDIT / 'runtime-independent-run.json'),
        'initialCheckerSnapshot': pin(AUDIT / 'independent_runtime-initial.py'),
        'correctedSuccessfulReceipt': pin(AUDIT / 'runtime-independent-run-final.json'),
        'modelInferenceCalls': 0,
    },
    'retainedFinalizerFailure': {
        'scope': 'First read-only evidence aggregation and archive check; no experiment or model execution.',
        'exitCode': 1,
        'reason': 'A quoted source-substring check was parsed as string XOR and raised TypeError before either new aggregate report was created.',
        'correction': 'Correct only the finalizer source-string delimiter, retaining the initial checker snapshot and actual failed receipt. All scientific inputs, freezes, scored outputs and original independent audits remain unchanged.',
        'originalFailureReceipt': pin(AUDIT / 'archive-independent-run.json'),
        'initialCheckerSnapshot': pin(AUDIT / 'finalize_audit-initial.py'),
        'modelInferenceCalls': 0,
    },
    'modelInferenceCalls': 0,
    'sourceQueriesExecuted': 0,
    'limitations': list(dict.fromkeys(runtime['limitations'] + result['limitations'] + [
        'This audit establishes observed complete-input output parity and provenance; it is not official leaderboard acceptance or an accepted first-place ranking.',
        'The independent runtime check fingerprints the five enumerated distributions plus actual core sources and native extension; it does not claim every system component or identical build provenance.',
    ])),
}
write_new(FINAL, final)
print(json.dumps({'status': final['status'], 'passed': final['passed'], 'path': str(FINAL), 'bytes': FINAL.stat().st_size, 'sha256': digest(FINAL), 'independentCheckCounts': final['independentCheckCounts'], 'archiveFiles': len(archive_files), 'archiveBytes': archive_report['totalBytes']}, indent=2))
