import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { root } from './lib/local-config.mjs'

const read = name => JSON.parse(readFileSync(path.join(root, name), 'utf8').replace(/^\uFEFF/, ''))
const backend = read('docs/evidence/interview/backend-tests.json')
const identity = read('docs/evidence/interview/release-identity.json')
const operations = read('docs/evidence/interview/operations.json')
const clean = read('docs/evidence/interview/clean-start.json')
const diagnostics = read('docs/evidence/interview/diagnostics.json')
const migration = read('docs/evidence/interview/d-drive-migration.json')
const functional = read('docs/evidence/complete/cluster-functional.json')
const ui = read('docs/evidence/complete/cluster-ui.json')
const faults = read('docs/evidence/complete/cluster-faults.json')
const arguments_ = process.argv.slice(2)
const longArgument = arguments_.find(value => value.startsWith('--long='))
const matrix = arguments_.filter(value => !value.startsWith('--long=')).map(directory => {
  const file = path.posix.join('docs/evidence/complete', directory, 'result.json')
  const result = read(file)
  return { file, status: result.status, connections: result.startedWith, senders: result.senderCount,
    receivingDevices: result.receiverCount, groupMembers: result.groupMembers,
    seconds: result.sendDurationSeconds, rate: result.actualSendRate, logicalMessages: result.generated,
    saved: result.receiptCount, everyReceiverCounts: result.receiverCountsBeforeSync,
    expectedDeviceDeliveries: result.expectedDeviceDeliveries, deviceDeliveries: result.deviceDeliveries,
    missingAfterSync: result.missingAfterSync, realtimeP99Ms: result.realtimeP99Ms,
    receiverP99Ms: result.receiverP99Ms, latencyTargetMs: result.latencyTargetMs,
    configuredSeconds: result.configuredSeconds, criteria: result.criteria }
})
assert.equal(matrix.length, 3, 'Supply all three final matrix directories')
assert(matrix.every(result => result.connections === 500 && result.configuredSeconds === 60
  && result.latencyTargetMs === 500 && result.receiverP99Ms?.length === result.receivingDevices
  && result.criteria.allSendsSaved && result.criteria.allRealtimeDelivered
  && result.criteria.connectionsSustained && result.criteria.rateWithinFivePercent))
for (const [index, expected] of [[10, 1, 2], [10, 3, 4], [50, 5, 4]].entries())
  assert.deepEqual([matrix[index].senders, matrix[index].receivingDevices, matrix[index].groupMembers], expected)
assert.equal(backend.tests, 132)
assert.equal(backend.failures + backend.errors + backend.skipped, 0)
for (const result of [operations, clean, functional, ui, faults, diagnostics, migration]) assert.equal(result.status, 'PASS')
assert.equal(functional.checks.length, 7, 'Require the current per-connection reply regression')
assert.equal(identity.backendTests, backend.tests)
assert(identity.running.every(service => service.testedApplicationEntriesIdentical))
const shortLoadLatencyTargetMet = matrix.every(result => result.status === 'PASS'
  && result.criteria.realtimeLatencyTarget && result.receiverP99Ms.every(value => value <= 500))
let currentFullLoad = null
if (longArgument) {
  const run = longArgument.slice('--long='.length)
  const file = path.posix.join('docs/evidence/complete', run, 'result.json')
  const result = read(file)
  assert(result.startedWith === 500 && result.senderCount === 50 && result.receiverCount === 5
    && result.receiverUsers === 3 && result.configuredSeconds === 1800 && result.configuredRate === 100
    && result.latencyTargetMs === 500 && result.receiverP99Ms?.length === 5)
  const progressFile = path.posix.join('docs/evidence/performance', `${run}-progress.json`)
  const progress = existsSync(path.join(root, progressFile)) ? read(progressFile) : null
  if (progress) assert.equal(progress.loadResult, file)
  const stagesFile = path.posix.join('docs/evidence/performance', `${run}-stages.json`)
  const stages = existsSync(path.join(root, stagesFile)) ? read(stagesFile) : null
  if (stages) {
    assert.equal(stages.loadResult, file)
    assert.equal(stages.savedMessages, result.syncSavedCount)
  }
  currentFullLoad = { file, status: result.status, generated: result.generated,
    connections: result.startedWith, activeConnectionsAtEnd: result.activeConnectionsAtEnd,
    sendingDevices: result.senderCount, receivingDevices: result.receiverCount, receivingUsers: result.receiverUsers,
    configuredRate: result.configuredRate, configuredSeconds: result.configuredSeconds,
    savedReceipts: result.receiptCount, sqlSavedMessages: result.syncSavedCount,
    sendErrors: result.errors.length, missingAfterSync: result.missingAfterSync,
    expectedDeviceDeliveries: result.expectedDeviceDeliveries,
    deviceDeliveries: result.deviceDeliveries, receiverCountsBeforeSync: result.receiverCountsBeforeSync,
    receiptP99Ms: result.receiptP99Ms, realtimeP50Ms: result.realtimeP50Ms,
    realtimeP95Ms: result.realtimeP95Ms, realtimeP99Ms: result.realtimeP99Ms,
    receiverP99Ms: result.receiverP99Ms, criteria: result.criteria,
    actualSendRate: result.actualSendRate, sendDurationSeconds: result.sendDurationSeconds,
    realtimeDrainSeconds: result.realtimeDrainSeconds,
    stageEvidence: stages ? stagesFile : null, auditStages: stages?.stages ?? null,
    progressEvidence: progress ? progressFile : null,
    peakCumulativeP99Ms: progress?.peakCumulativeP99Ms ?? null,
    transientSamples: progress?.samples.filter(sample => sample.p99Ms > 500) ?? null }
}
const latencyTargetMet = shortLoadLatencyTargetMet
  && (!currentFullLoad || currentFullLoad.criteria.realtimeLatencyTarget)
const longLoadIntegrityMet = !currentFullLoad || ['allSendsSaved', 'allRealtimeDelivered',
  'connectionsSustained', 'rateWithinFivePercent'].every(key => currentFullLoad.criteria[key])
const summary = { status: !longLoadIntegrityMet ? 'LONG_LOAD_FAILED'
    : !latencyTargetMet ? 'LATENCY_TARGET_NOT_MET' : currentFullLoad ? 'PASS' : 'PENDING_LONG_LOAD',
  checkedAt: new Date().toISOString(), latencyTargetMs: 500, latencyTargetMet, shortLoadLatencyTargetMet,
  oneSecondMilestoneMet: matrix.every(result => result.receiverP99Ms.every(value => value <= 1000))
    && (!currentFullLoad || currentFullLoad.receiverP99Ms.every(value => value <= 1000)),
  backend: { tests: backend.tests, failures: backend.failures, errors: backend.errors, skipped: backend.skipped },
  operationsChecks: operations.checks.length, cleanStartChecks: clean.checks, matrix,
  diagnosticsChecks: diagnostics.checks.length, defaultLoggingRestored: diagnostics.restoredDefaultLogging,
  driveMigration: migration,
  functionalChecks: functional.checks.length, uiChecks: ui.checks.length, uiErrors: ui.pageErrors,
  faultChecks: faults.checks.length, recoveries: faults.recoveries,
  applicationEntryIdentity: identity, githubWorkPerformed: false, currentFullLoad,
  historicalFullLoad: { file: 'docs/evidence/complete/load-2026-12-05T03-01-02-118Z/result.json',
    rerunOnThisRevision: false, scope: 'Earlier revision baseline, not relabeled as a current-revision 30-minute run' },
  limits: ['Same shared Docker Desktop host; no native Linux/macOS host or cross-machine deployment tested',
    'Fixed-rate short load matrix, not maximum-throughput discovery; demo accounts and device connections',
    'Latency target is each device whole-run P99, not every rolling window or a maximum-delay guarantee; retain cumulative samples and transient spikes',
    'Single MySQL/Redis/broker; no middleware HA or network-partition validation',
    'Runtime operations credential restriction does not replace TLS/admin account separation for public deployment'] }
writeFileSync(path.join(root, 'docs/evidence/interview/validation-summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))
