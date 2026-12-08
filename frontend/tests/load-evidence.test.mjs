import test from 'node:test'
import assert from 'node:assert/strict'
import { statistics, deliveryEvidence, connectionEvidence } from './load-evidence.mjs'

test('nearest-rank percentiles retain slow samples and empty runs cannot pass', () => {
  assert.equal(statistics([...Array(99).fill(10), 900]).p99, 10)
  assert.equal(statistics([...Array(98).fill(10), 800, 900]).p99, 800)
  assert.equal(statistics([]).p99, null)
  assert.throws(() => statistics([NaN]))
})

test('ACK evidence requires every expected ID exactly once from the receiver', () => {
  const line = (id, device = 'abc-def') => `DELIVERY_ACK messageId=${id} conversationId=7 seq=${id} receiverDevice=${device} receiveToAckMs=200\n`
  assert.equal(deliveryEvidence(line(1) + line(2), '7', ['1', '2'], 'abc-def').complete, true)
  for (const log of [line(1), line(1) + line(1), line(1) + line(2, 'aaa'), line(1) + line(2) + line(3),
    line(1) + line(2) + 'DELIVERY_METRICS_DROPPED']) {
    assert.equal(deliveryEvidence(log, '7', ['1', '2'], 'abc-def').complete, false)
  }
  assert.equal(deliveryEvidence('', '7', [], 'abc-def').complete, false)
})

test('a peak connection count cannot substitute for sustained fresh coverage', () => {
  const samples = [0, 10000, 20000, 30000].map(at => ({ at, count: 500, fresh: true }))
  assert.equal(connectionEvidence(samples, 5000, 25000, 500).complete, true)
  assert.equal(connectionEvidence(samples.slice(1, 3), 5000, 25000, 500).complete, false)
  assert.equal(connectionEvidence(samples.map((s, i) => ({ ...s, count: i === 1 ? 499 : 500 })), 5000, 25000, 500).complete, false)
  assert.equal(connectionEvidence(samples.map(s => ({ ...s, fresh: false })), 5000, 25000, 500).complete, false)
  assert.equal(connectionEvidence([samples[0], { ...samples[3], at: 60000 }], 5000, 55000, 500).complete, false)
})
