import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { root } from './lib/local-config.mjs'

const [logFile, run] = process.argv.slice(2)
assert(logFile && /^load-[0-9TZ-]+$/.test(run || ''), 'Usage: node scripts/capture-load-progress.mjs LOG_FILE LOAD_DIRECTORY')
const resultFile = path.posix.join('docs/evidence/complete', run, 'result.json')
const result = JSON.parse(readFileSync(path.join(root, resultFile), 'utf8'))
const samples = readFileSync(path.resolve(root, logFile), 'utf8').split(/\r?\n/)
  .filter(line => line.startsWith('{"elapsedSeconds":')).map(line => JSON.parse(line))
assert.equal(samples.length, result.samples.length, 'Console and structured sample counts differ')
for (const [index, sample] of samples.entries()) {
  const recorded = result.samples[index]
  assert.equal(sample.elapsedSeconds, Math.floor(recorded.elapsedSeconds))
  assert.equal(sample.generated, recorded.generated)
  assert.equal(sample.receipts, recorded.receipts)
  assert.equal(sample.received, recorded.realTimeUnique)
  assert(sample.p99Ms === null || Number.isFinite(sample.p99Ms))
}
const report = { loadResult: resultFile, source: 'Load stdout cumulative progress, cross-checked against result.json sample counts and counters',
  samples, peakCumulativeP99Ms: Math.max(0, ...samples.map(sample => sample.p99Ms || 0)),
  scope: 'These are cumulative percentiles since the run began, not independent rolling-window percentiles. A lower final percentile does not erase earlier transient spikes.' }
const directory = path.join(root, 'docs/evidence/performance')
mkdirSync(directory, { recursive: true })
const file = path.join(directory, `${run}-progress.json`)
writeFileSync(file, JSON.stringify(report, null, 2))
console.log(JSON.stringify({ file: path.relative(root, file).replaceAll(path.sep, '/'), samples: samples.length,
  peakCumulativeP99Ms: report.peakCumulativeP99Ms }))
