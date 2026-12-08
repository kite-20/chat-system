import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { ClusterClient, until, sleep, lockClusterRun } from './cluster-client.mjs'
import { composeArgs } from '../../scripts/lib/local-config.mjs'
lockClusterRun()

const root = fileURLToPath(new URL('../../', import.meta.url))
const compose = composeArgs()
const execute = promisify(execFile)
const docker = async (...args) => (await execute('docker', [...compose, ...args],
  { encoding: 'utf8', windowsHide: true, timeout: 60000 })).stdout
const sql = async query => (await docker('exec', '-T', 'mysql', 'sh', '-c',
  'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_complete --batch --skip-column-names --raw -e "$1"', 'sh', query)).trim()
const clients = [], checks = [], recoveries = []
const check = text => { checks.push(text); console.log(`PASS ${text}`) }
const a = new ClusterClient('alice', 0), b = new ClusterClient('bob', 1)
clients.push(a, b)
let result
try {
  await a.login(); await a.connect(); await b.login(); await b.connect()
  await until(async () => (await a.api('metrics')).mqReady && (await b.api('metrics')).mqReady)
  const conversation = (await a.api('conversations')).find(c => c.type === 'DIRECT')
  const before = conversation.lastSeq
  const previousProcess = (await b.api('metrics')).gateway.processInstance
  const gatewayStarted = performance.now()
  await docker('kill', '-s', 'SIGKILL', 'gateway-b')
  await until(() => !b.client.connected)
  const id = (await a.saved(conversation.id, 'gateway B was killed')).clientMessageId
  await docker('up', '-d', '--no-deps', '--wait', '--wait-timeout', '50', 'gateway-b')
  await b.connect()
  const recovered = await b.sync(conversation, before)
  assert(recovered.messages.some(m => m.clientMessageId === id))
  recoveries.push({ dependency: 'gateway-b', recoveryMs: performance.now() - gatewayStarted,
    measurement: 'SIGKILL request through restart, reconnect and SQL sequence recovery', recoveredMessages: 1 })
  const current = (await b.api('metrics')).gateway
  assert.notEqual(current.processInstance, previousProcess)
  const stale = JSON.stringify({ version: 1, targetProcess: previousProcess,
    messageId: Number(recovered.messages[0].id), conversationId: Number(conversation.id), seq: Number(recovered.messages[0].seq) })
  await docker('exec', '-T', 'redis', 'redis-cli', 'PUBLISH',
    `chujian:chat:gateway:v1:node:gateway-b:${current.processInstance}`, stale)
  await until(async () => (await b.api('metrics')).gateway.invalid > current.invalid)
  check('killed gateway recovers with a new process ID; offline message sync succeeds; stale process notification is rejected')

  await docker('stop', '-t', '1', 'redis')
  const unavailable = a.send(conversation.id, 'must not bypass shared quota while Redis is down')
  await until(() => a.errors.has(unavailable))
  assert.equal(a.errors.get(unavailable).code, 'RATE_LIMIT_UNAVAILABLE')
  assert.equal(await sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${unavailable}'`), '0')
  const redisStarted = performance.now()
  await docker('up', '-d', '--no-deps', '--wait', 'redis')
  await until(async () => {
    const aa = await a.api('metrics'), bb = await b.api('metrics')
    return aa.gateway.directoryFresh && bb.gateway.directoryFresh && aa.gateway.subscribed && bb.gateway.subscribed
  })
  a.errors.delete(unavailable)
  await a.saved(conversation.id, 'must not bypass shared quota while Redis is down', unavailable)
  await until(() => b.messages.has(unavailable))
  recoveries.push({ dependency: 'redis', recoveryMs: performance.now() - redisStarted,
    measurement: 'Redis restart request through fresh subscriptions and real-time original-ID retry receipt', rejectedBeforeRecovery: true })
  check('Redis outage rejects new sends without saving; recovery rebuilds subscriptions and original-ID retry works')

  await docker('stop', '-t', '1', 'broker')
  const pending = await a.saved(conversation.id, 'persisted while MQ broker is down')
  const eventId = await sql(`SELECT e.id FROM outbox_events e JOIN messages m ON m.id=e.message_id WHERE m.client_message_id='${pending.clientMessageId}'`)
  await until(async () => await sql(`SELECT status FROM outbox_events WHERE id=${eventId}`) === 'FAILED', 90000, 'outbox reaches max attempts')
  assert.equal(await sql(`SELECT COUNT(*) FROM messages WHERE client_message_id='${pending.clientMessageId}'`), '1')
  const mqStarted = performance.now()
  await docker('up', '-d', '--no-deps', '--wait', '--wait-timeout', '50', 'broker')
  execFileSync(process.execPath, [path.join(root, 'scripts/cluster-outbox.mjs'), 'replay', eventId],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 })
  await until(async () => await sql(`SELECT status FROM outbox_events WHERE id=${eventId}`) === 'PUBLISHED', 60000, 'failed event replay')
  await until(() => b.messages.has(pending.clientMessageId), 60000, 'MQ recovers and delivers')
  assert.equal(await sql(`SELECT replay_count FROM outbox_events WHERE id=${eventId}`), '1')
  recoveries.push({ dependency: 'rocketmq', recoveryMs: performance.now() - mqStarted,
    measurement: 'Broker restart request through manual FAILED replay, PUBLISHED and receiver real-time frame',
    manualReplayRequired: true, replayCount: 1 })
  check('MQ outage preserves committed message; exhausted outbox event replays and reaches the other gateway after recovery')
  result = { status: 'PASS', checks, recoveries, checkedAt: new Date().toISOString() }
} catch (error) {
  result = { status: 'FAIL', checks, recoveries, error: error.stack, checkedAt: new Date().toISOString() }
  process.exitCode = 1
} finally {
  await Promise.allSettled(clients.map(client => client.close()))
  await docker('up', '-d', '--no-deps', 'redis', 'broker', 'gateway-b').catch(() => {})
  await mkdir(path.join(root, 'docs/evidence/complete'), { recursive: true })
  await writeFile(path.join(root, 'docs/evidence/complete/cluster-faults.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
}
