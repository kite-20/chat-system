import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { ClusterClient, lockClusterRun, until } from '../frontend/tests/cluster-client.mjs'
import { composeArgs, readSettings, root } from './lib/local-config.mjs'

lockClusterRun()
const settings = readSettings()
const originalEnvironment = { ...process.env }
const debugEnvironment = { ...originalEnvironment, CHAT_TRACE_LOG_LEVEL: 'DEBUG' }
const docker = (environment, ...args) => execFileSync('docker', [...composeArgs(), ...args], {
  cwd: root, env: environment, encoding: 'utf8', windowsHide: true,
  timeout: 150000, maxBuffer: 8 * 1024 * 1024,
})
const clients = [new ClusterClient('alice', 0), new ClusterClient('bob', 1)]
const checks = []
let result = { status: 'FAIL', checks }
let debugApplied = false
try {
  debugApplied = true
  docker(debugEnvironment, 'up', '-d', '--no-deps', '--no-build', '--wait', '--wait-timeout', '100', 'gateway-a', 'gateway-b')
  const started = new Date().toISOString()
  for (const client of clients) {
    await client.login()
    await client.connect()
  }
  await until(async () => {
    const snapshots = await Promise.all(clients.map(client => client.api('metrics')))
    return snapshots.every(snapshot => snapshot.mqReady && snapshot.gateway.directoryFresh && snapshot.gateway.subscribed)
  }, 90000, 'debug gateways ready')
  const conversation = (await clients[0].api('conversations')).find(item => item.type === 'DIRECT')
  const text = `diagnostic-${randomUUID()}`
  const receipt = await clients[0].saved(conversation.id, text)
  await until(() => clients[1].messages.has(receipt.clientMessageId), 30000, 'diagnostic cross-gateway message')
  checks.push('A real message was saved and received across gateways while DEBUG was enabled')
  const required = ['MQ_SEND_OK', 'LOCAL_ENQUEUED', 'RELAY_SENT', 'RELAY_HANDLED']
  let selected = []
  await until(() => {
    const logs = docker(debugEnvironment, 'logs', '--no-color', '--since', started, 'gateway-a', 'gateway-b')
    selected = logs.split(/\r?\n/).filter(line =>
      line.includes('chat_stage=') && new RegExp(`messageId=${receipt.messageId}(?:\\s|$)`).test(line))
    return required.every(stage => selected.some(line => line.includes(`chat_stage=${stage} `)))
  }, 20000, 'all four stage logs')
  const filtered = selected.join('\n')
  for (const value of [text, settings.CHAT_CLUSTER_OPS_TOKEN, settings.CHAT_CLUSTER_DB_PASSWORD,
    settings.CHAT_CLUSTER_DB_ROOT_PASSWORD].filter(Boolean)) assert(!filtered.includes(value))
  checks.push('All four message-stage DEBUG markers were observed for the same SQL message ID without body or local credentials')
  const trace = execFileSync(process.execPath, ['scripts/diagnose.mjs', 'trace', receipt.messageId], {
    cwd: root, env: originalEnvironment, encoding: 'utf8', windowsHide: true, timeout: 30000,
  })
  assert(trace.includes(receipt.messageId) && trace.includes('PUBLISHED'))
  for (const name of ['conversation_id', 'client_message_id', 'last_mq_message_id', 'dispatched_users']) assert(trace.includes(name))
  for (const value of [text, settings.CHAT_CLUSTER_OPS_TOKEN, settings.CHAT_CLUSTER_DB_PASSWORD,
    settings.CHAT_CLUSTER_DB_ROOT_PASSWORD].filter(Boolean)) assert(!trace.includes(value))
  checks.push('Read-only trace CLI returned real message, Outbox and publication/consumption audit metadata without message body or local credentials')
  result = { status: 'PASS', checks, messageId: receipt.messageId, stages: required }
} catch (error) {
  result.error = error.stack
  process.exitCode = 1
} finally {
  await Promise.allSettled(clients.map(client => client.close()))
  if (debugApplied) {
    try {
      docker(originalEnvironment, 'up', '-d', '--no-deps', '--no-build', '--wait', '--wait-timeout', '100', 'gateway-a', 'gateway-b')
      result.restoredDefaultLogging = originalEnvironment.CHAT_TRACE_LOG_LEVEL === undefined
        || originalEnvironment.CHAT_TRACE_LOG_LEVEL === 'INFO'
    } catch (error) {
      result.status = 'FAIL'
      result.restoreError = error.message
      process.exitCode = 1
    }
  }
  result.checkedAt = new Date().toISOString()
  result.scope = 'One real cross-gateway message, SQL trace and stage-log inspection; enqueued logs do not prove device persistence or read state.'
  mkdirSync(path.join(root, 'docs/evidence/interview'), { recursive: true })
  writeFileSync(path.join(root, 'docs/evidence/interview/diagnostics.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
}
