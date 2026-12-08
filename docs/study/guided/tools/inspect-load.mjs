import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const file = path.resolve(root, process.argv[2] || 'docs/evidence/complete/load-2026-12-06T00-31-20-918Z/result.json')
const result = JSON.parse(fs.readFileSync(file, 'utf8'))
const fields = ['status', 'criteria', 'startedWith', 'senderCount', 'receiverCount', 'receiverUsers',
  'configuredRate', 'configuredSeconds', 'generated', 'receiptCount', 'deviceDeliveries',
  'expectedDeviceDeliveries', 'realtimeSampleCount', 'missingAfterSync', 'failureRate',
  'realtimeP50Ms', 'realtimeP95Ms', 'realtimeP99Ms', 'receiverP99Ms', 'latencyTargetMs', 'scope']
console.log(JSON.stringify({ file, ...Object.fromEntries(fields.map(key => [key, result[key]])) }, null, 2))
