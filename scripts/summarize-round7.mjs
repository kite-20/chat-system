import { readFile, readdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../docs/evidence/round7-capacity-2026-11-16/', import.meta.url))
const json = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
const percentile = (values, fraction) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.ceil(sorted.length * fraction) - 1] : null
}
const runs = []
for (const entry of await readdir(root, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const directory = path.join(root, entry.name)
  let result
  try { result = await json(path.join(directory, 'result.json')) }
  catch (error) { if (error.code === 'ENOENT') continue; throw error }
  const run = { name: entry.name, result }
  try { run.runner = await json(path.join(directory, 'runner-result.json')) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  try {
    const log = await readFile(path.join(directory, 'backend.log'), 'utf8')
    run.transport = {}
    for (const event of ['CHAT_INBOUND_REJECT', 'CHAT_INBOX_LIMIT', 'CHAT_OUTBOUND_LIMIT',
      'CHAT_WRITE_LIMIT', 'CHAT_TRANSPORT_ERROR', 'CHAT_HANDLER_ERROR', 'CHAT_AUTH_TIMEOUT']) {
      run.transport[event] = [...log.matchAll(new RegExp(`\\b${event}\\b`, 'g'))].length
    }
    run.maxOutboundQueued = Math.max(0, ...[...log.matchAll(/CHAT_QUEUE channel=outbound active=\d+ queued=(\d+)/g)].map(row => Number(row[1])))
    const samples = await json(path.join(directory, 'ack-samples.json'))
    const sampleKeys = new Set(samples.map(row => `${row.id}:${row.device}`))
    const phaseRows = [...log.matchAll(/DELIVERY_ACK messageId=(\d+) conversationId=\d+ seq=\d+ receiverDevice=([a-f0-9-]+) receiveToAckMs=([\d.]+) commitMs=(null|[\d.-]+) dispatchMs=(null|[\d.-]+) consumeMs=(null|[\d.-]+) pushMs=(null|[\d.-]+)/g)]
      .filter(row => sampleKeys.has(`${row[1]}:${row[2]}`))
      .map(row => ({ milliseconds: Number(row[3]), ...Object.fromEntries(
        ['commitMs', 'dispatchMs', 'consumeMs', 'pushMs'].map((field, index) =>
          [field, row[index + 4] === 'null' ? null : Number(row[index + 4])])) }))
    const complete = phaseRows.filter(row => [row.commitMs, row.dispatchMs, row.consumeMs, row.pushMs]
      .every(value => typeof value === 'number' && Number.isFinite(value)))
    run.phases = { ackSamples: samples.length, completePhaseSamples: complete.length,
      limitation: 'Phase distributions cover only samples with every phase recorded. HTTP catch-up can ACK before MQ push.' }
    const phases = {
      receiveToCommit: row => row.commitMs,
      commitToDispatch: row => row.dispatchMs - row.commitMs,
      dispatchToConsume: row => row.consumeMs - row.dispatchMs,
      consumeToPush: row => row.pushMs - row.consumeMs,
      pushToAck: row => row.milliseconds - row.pushMs,
    }
    for (const [name, select] of Object.entries(phases)) {
      const values = complete.map(select)
      run.phases[name] = { p50: percentile(values, .5), p99: percentile(values, .99) }
    }
    const outbox = await json(path.join(directory, 'outbox.json'))
    const waiting = outbox.flatMap(sample => sample.states.filter(state => ['PENDING', 'PROCESSING'].includes(state.status)))
    run.maxObservedWaitingEvents = Math.max(0, ...outbox.map(sample =>
      sample.states.filter(state => ['PENDING', 'PROCESSING'].includes(state.status)).reduce((count, state) => count + state.count, 0)))
    run.maxObservedWaitingAgeMs = Math.max(0, ...waiting.map(state => state.oldestAgeMs))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    run.partialEvidence = 'Some optional measurements are absent; do not count them as passing.'
  }
  runs.push(run)
}
const tests = []
for (const file of ['observability-tests.log', 'observability-tests-retry.log', 'fix-tests.log', 'final-tests.log']) {
  try {
    const log = await readFile(path.join(root, file), 'utf8')
    const total = [...log.matchAll(/^\[(?:INFO|ERROR)\] Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)\s*$/gm)].at(-1)
    tests.push({ file, count: Number(total?.[1]), failures: Number(total?.[2]), errors: Number(total?.[3]),
      skipped: Number(total?.[4]), passed: Boolean(total && total[2] === '0' && total[3] === '0' && log.includes('BUILD SUCCESS')) })
  } catch (error) { if (error.code !== 'ENOENT') throw error }
}
const summary = { generatedAt: new Date().toISOString(), runs, tests,
  targetWorkloadVerified: runs.some(run => run.result.targetWorkloadVerified === true),
  resumeBenchmarkClaimVerified: false,
  limitations: ['Shared host; quotas do not establish a dedicated 4-core/8GB machine.',
    '500 connections include 498 idle devices; only one receiver is a real browser.'] }
if (process.argv.includes('--final')) {
  summary.originalDevelopmentData = await json(path.join(root, 'data-result.json'))
  summary.runtime = await json(path.join(root, 'runtime-health-final.json'))
  summary.staticChecks = await json(path.join(root, 'static-checks-final.json'))
  summary.sourceHashes = 'source-hashes-final.json'
}
const output = path.join(root, process.argv.includes('--final') ? 'validation-summary.json' : `summary-${Date.now()}.json`)
await writeFile(output, JSON.stringify(summary, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ output, runs: runs.map(run => ({ name: run.name, passed: run.result.passed,
  functionalPassed: run.result.functionalPassed, p99: run.result.ackEvidence?.milliseconds?.p99,
  transport: run.transport, maxObservedWaitingEvents: run.maxObservedWaitingEvents })) }, null, 2))
