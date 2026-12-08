import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { ClusterClient, endpoints, lockClusterRun } from './cluster-client.mjs'
import { readSettings } from '../../scripts/lib/local-config.mjs'

lockClusterRun()
const settings = readSettings()
const alice = new ClusterClient('alice')
const checks = []
let result
try {
  const read = async headers => fetch(`${endpoints[0].http}/api/metrics`, {
    headers, signal: AbortSignal.timeout(15000),
  })
  assert.equal((await read({ 'X-Chat-Ops-Token': settings.CHAT_CLUSTER_OPS_TOKEN })).status, 401)
  checks.push('Operations credential without a login is rejected')
  await alice.login()
  assert.equal((await read({ Cookie: alice.cookie })).status, 403)
  assert.equal((await read({ Cookie: alice.cookie, 'X-Chat-Ops-Token': 'incorrect-credential' })).status, 403)
  checks.push('Ordinary authenticated user and wrong operations credential are rejected')
  const allowed = await read({ Cookie: alice.cookie, 'X-Chat-Ops-Token': settings.CHAT_CLUSTER_OPS_TOKEN })
  assert.equal(allowed.status, 200)
  const body = await allowed.text()
  assert(!body.includes(settings.CHAT_CLUSTER_OPS_TOKEN))
  assert.equal(JSON.parse(body).gateway.nodeId, 'gateway-a')
  checks.push('Login plus operations credential reads counters without credential disclosure')
  await alice.api('auth/logout', 'POST')
  assert.equal((await read({ Cookie: alice.cookie, 'X-Chat-Ops-Token': settings.CHAT_CLUSTER_OPS_TOKEN })).status, 401)
  checks.push('Revoked login cannot read metrics even with operations credential')
  result = { status: 'PASS', checks, checkedAt: new Date().toISOString() }
} catch (error) {
  result = { status: 'FAIL', checks, error: error.message, checkedAt: new Date().toISOString() }
  process.exitCode = 1
}
const directory = new URL('../../docs/evidence/interview/', import.meta.url)
await mkdir(directory, { recursive: true })
await writeFile(fileURLToPath(new URL('operations.json', directory)), JSON.stringify(result, null, 2))
console.log(JSON.stringify(result))
