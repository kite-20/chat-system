export function statistics(values) {
  if (!values.length) return { count: 0, min: null, p50: null, p95: null, p99: null, max: null }
  if (!values.every(value => Number.isFinite(value) && value >= 0)) throw new Error('Invalid latency sample')
  const sorted = [...values].sort((a, b) => a - b)
  const percentile = p => sorted[Math.ceil(sorted.length * p) - 1]
  return { count: sorted.length, min: sorted[0], p50: percentile(0.5), p95: percentile(0.95),
    p99: percentile(0.99), max: sorted.at(-1) }
}

export function deliveryEvidence(log, conversation, expectedIds, receiverDevice) {
  const samples = [...log.matchAll(/DELIVERY_ACK messageId=(\d+) conversationId=(\d+) seq=(\d+) receiverDevice=([a-f0-9-]+) receiveToAckMs=([\d.]+)/g)]
    .filter(match => match[2] === conversation)
    .map(match => ({ id: match[1], seq: match[3], device: match[4], milliseconds: Number(match[5]) }))
  const expected = new Set(expectedIds), counts = new Map()
  for (const sample of samples) counts.set(sample.id, (counts.get(sample.id) || 0) + 1)
  const missing = [...expected].filter(id => !counts.has(id))
  const duplicates = [...counts].filter(([, count]) => count !== 1).map(([id]) => id)
  const unexpected = [...counts.keys()].filter(id => !expected.has(id))
  const wrongDevice = samples.filter(sample => sample.device !== receiverDevice).length
  const dropped = log.includes('DELIVERY_METRICS_DROPPED')
  return { complete: expected.size > 0 && expected.size === expectedIds.length && !missing.length &&
    !duplicates.length && !unexpected.length && !wrongDevice && !dropped,
  missing, duplicates, unexpected, wrongDevice, dropped, samples,
  milliseconds: statistics(samples.map(sample => sample.milliseconds)) }
}

export function connectionEvidence(samples, start, end, required, maxGapMs = 25000) {
  const sorted = samples.filter(row => row.at >= start - maxGapMs && row.at <= end + maxGapMs)
    .sort((a, b) => a.at - b.at)
  const inside = sorted.filter(row => row.at >= start && row.at <= end)
  const before = sorted.filter(row => row.at <= start).at(-1)
  const after = sorted.find(row => row.at >= end)
  const gaps = [start - (before?.at ?? -Infinity), (after?.at ?? Infinity) - end]
  for (let index = 1; index < sorted.length; index++) gaps.push(sorted[index].at - sorted[index - 1].at)
  const covered = [before, ...inside, after].filter(Boolean)
  return { complete: end > start && covered.length > 0 && gaps.every(gap => gap <= maxGapMs) &&
    covered.every(row => row.count === required && row.fresh === true),
  required, sampleCount: covered.length, min: covered.length ? Math.min(...covered.map(row => row.count)) : null,
  max: covered.length ? Math.max(...covered.map(row => row.count)) : null,
  maxGapMs: gaps.every(Number.isFinite) ? Math.max(...gaps) : null }
}
