import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { ClusterClient, until, sleep, lockClusterRun } from './cluster-client.mjs'
import { composeArgs } from '../../scripts/lib/local-config.mjs'
lockClusterRun()

const root = fileURLToPath(new URL('../../', import.meta.url))
const evidence = path.join(root, 'docs/evidence/complete')
const clients = [], checks = []
const compose = composeArgs()
const docker = (...args) => execFileSync('docker', [...compose, ...args], { encoding: 'utf8', windowsHide: true, timeout: 60000 })
const sql = query => docker('exec', '-T', 'mysql', 'sh', '-c',
  'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_complete --batch --skip-column-names --raw -e "$1"', 'sh', query).trim()
const check = name => { checks.push(name); console.log(`PASS ${name}`) }
async function open(user, node) {
  const client = new ClusterClient(user, node); clients.push(client)
  await client.login(); await client.connect(1 - node)
  return client
}
let result
try {
  const alice = await open('alice', 0), bob = await open('bob', 1), alice2 = await open('alice', 1)
  const aliceLocalPeer = await open('alice', 0)
  await until(async () => {
    const a = await alice.api('metrics'), b = await bob.api('metrics')
    return a.mqReady && b.mqReady && a.gateway.directoryFresh && b.gateway.directoryFresh
  }, 90000, 'both gateways and MQ ready')
  const direct = (await alice.api('conversations')).find(c => c.type === 'DIRECT')
  const request = randomUUID()
  const first = await alice.saved(direct.id, 'cluster direct A to B', request)
  await until(() => bob.messages.has(request) && alice2.messages.has(request))
  assert.equal(bob.messages.get(request).id, first.messageId)
  check('A-to-B real-time delivery and sender other-device delivery without HTTP sync')
  const rejectedId = alice.send(direct.id, '')
  await until(() => alice.errors.has(rejectedId))
  const barrier = await aliceLocalPeer.saved(direct.id, 'same-node receipt routing barrier')
  await until(() => alice.messages.has(barrier.clientMessageId) && aliceLocalPeer.messages.has(request))
  await sleep(300)
  assert.equal(aliceLocalPeer.rawReceiptIds.has(request), false)
  assert.equal(alice.rawReceiptIds.has(barrier.clientMessageId), false)
  assert.equal(aliceLocalPeer.rawErrorIds.has(rejectedId), false)
  check('same-node devices receive message copies but receipts and send errors stay on the originating connection')
  const reverse = await bob.saved(direct.id, 'cluster reverse B to A')
  await until(() => alice.messages.has(reverse.clientMessageId))
  check('B-to-A real-time delivery')
  const retry = await alice2.saved(direct.id, 'cluster direct A to B', request)
  assert.equal(retry.messageId, first.messageId)
  assert.equal(sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${request}'`), '1')
  assert.equal(sql(`SELECT COUNT(*) FROM outbox_events e JOIN messages m ON m.id=e.message_id WHERE m.client_message_id='${request}'`), '1')
  check('cross-node idempotent retry saves exactly one message and one outbox event')

  const reused = new ClusterClient('alice', 1); clients.push(reused)
  await assert.rejects(reused.connectWithTicket(alice.ticket))
  check('one-use ticket issued on one gateway cannot be reused on the other')

  const group = await alice.api('groups', 'POST', {
    name: `Cluster ${Date.now()}`, memberIds: [bob.user.id], clientRequestId: randomUUID(),
  })
  const groupMessage = await alice.saved(group.id, 'group cross gateway')
  await until(() => bob.messages.has(groupMessage.clientMessageId))
  await alice.api(`groups/${group.id}/members/${bob.user.id}`, 'DELETE')
  const forbidden = await alice.saved(group.id, 'removed member must not receive')
  await sleep(700)
  assert.equal(bob.messages.has(forbidden.clientMessageId), false)
  await assert.rejects(bob.api(`conversations/${group.id}/sync?afterSeq=0&membershipVersion=1`), e => e.status === 404)
  await alice.api(`groups/${group.id}/dissolve`, 'POST')
  check('remote delivery and sync enforce current group membership')

  const before = (await bob.api('conversations')).find(c => c.id === direct.id).lastSeq
  await bob.close()
  for (let i = 0; i < 125; i++) await alice.saved(direct.id, `offline recovery ${i}`)
  await bob.connect()
  const recovered = await bob.sync(direct, before)
  assert.equal(recovered.messages.length, 125)
  assert.equal(recovered.pages, 3)
  assert.equal(new Set(recovered.messages.map(m => m.id)).size, 125)
  check('125 offline messages recovered over 3 fixed-bound pages without duplicates')

  const metrics = await alice.api('metrics'), other = await bob.api('metrics')
  assert(metrics.gateway.sent > 0 || other.gateway.sent > 0)
  assert(metrics.gateway.received > 0 || other.gateway.received > 0)
  result = { status: 'PASS', checkedAt: new Date().toISOString(), checks, metrics: [metrics, other] }
} catch (error) {
  result = { status: 'FAIL', checkedAt: new Date().toISOString(), checks, error: error.stack }
  process.exitCode = 1
} finally {
  await Promise.allSettled(clients.map(client => client.close()))
  await mkdir(evidence, { recursive: true })
  await writeFile(path.join(evidence, 'cluster-functional.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ status: result.status, checks: checks.length, error: result.error }))
}
