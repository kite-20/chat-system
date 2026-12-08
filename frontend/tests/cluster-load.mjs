import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { ClusterClient, until, sleep, lockClusterRun } from './cluster-client.mjs'
lockClusterRun()

const number = (name, fallback, min, max) => {
  const value = Number(process.env[name] || fallback)
  assert(Number.isInteger(value) && value >= min && value <= max, `Invalid ${name}`)
  return value
}
const connections = number('CHAT_LOAD_CONNECTIONS', 20, 2, 1000)
const rate = number('CHAT_LOAD_RATE', 10, 1, 1000)
const seconds = number('CHAT_LOAD_SECONDS', 30, 1, 3600)
const senderCount = number('CHAT_LOAD_SENDERS', Math.min(10, connections - 1), 1, connections - 1)
const receiverCount = number('CHAT_LOAD_RECEIVERS', 1, 1, Math.min(50, connections - senderCount))
const receiverUsers = number('CHAT_LOAD_RECEIVER_USERS', 1, 1, Math.min(3, receiverCount))
const latencyTargetMs = number('CHAT_LOAD_P99_MS', 0, 0, 60000)
const run = `load-${new Date().toISOString().replace(/[:.]/g, '-')}`
const root = fileURLToPath(new URL('../../', import.meta.url))
const directory = path.join(root, 'docs/evidence/complete', run)
const clients = [], senders = [], receivers = [], conversations = [], starts = new Map(), receiptMs = [], deliveryMs = [], samples = []
const byReceiver = Array.from({ length: receiverCount }, () => new Set())
const receiverLatency = Array.from({ length: receiverCount }, () => [])
const receivedIds = new Set()
const receiptIds = new Set()
const establishedDemoFriendships = []
let sender, receiver, result, generated = 0, peakPending = 0, disconnected = 0
const receiptCount = () => senders.reduce((sum, client) => sum + client.receipts.size, 0)
const errorCount = () => senders.reduce((sum, client) => sum + client.errors.size, 0)
const quantile = (data, p) => data.length ? [...data].sort((a, b) => a - b)[Math.min(data.length - 1, Math.ceil(data.length * p) - 1)] : null
const onMessage = index => message => {
  const sent = starts.get(message.clientMessageId)
  if (sent === undefined || byReceiver[index].has(message.clientMessageId)) return
  byReceiver[index].add(message.clientMessageId)
  receivedIds.add(message.clientMessageId)
  const elapsed = performance.now() - sent
  deliveryMs.push(elapsed)
  receiverLatency[index].push(elapsed)
}
const onReceipt = receipt => {
  if (receiptIds.has(receipt.clientMessageId)) return
  receiptIds.add(receipt.clientMessageId)
  const sent = starts.get(receipt.clientMessageId)
  if (sent !== undefined) receiptMs.push(performance.now() - sent)
}
async function open(user, node, options) {
  const client = new ClusterClient(user, node, options); clients.push(client)
  await client.login(); await client.connect()
  return client
}
async function ensureFriendship(owner, member) {
  if ((await owner.api('friends')).some(friend => friend.id === member.user.id)) return
  const pending = (await owner.api('friend-requests')).find(request => request.status === 'PENDING'
    && ((request.senderId === owner.user.id && request.receiverId === member.user.id)
      || (request.senderId === member.user.id && request.receiverId === owner.user.id)))
  if (pending) {
    const recipient = pending.receiverId === owner.user.id ? owner : member
    await recipient.api(`friend-requests/${pending.id}/accept`, 'POST')
  } else {
    const request = await owner.api('friend-requests', 'POST', {
      targetUserId: member.user.id, clientRequestId: randomUUID(),
    })
    await member.api(`friend-requests/${request.id}/accept`, 'POST')
  }
  establishedDemoFriendships.push([owner.username, member.username])
}
await mkdir(directory, { recursive: true })
try {
  for (let i = 0; i < receiverCount; i++)
    receivers.push(await open(['bob', 'carol', 'dave'][i % receiverUsers], (i + 1) % 2, { onMessage: onMessage(i) }))
  receiver = receivers[0]
  const memberIds = [...new Set(receivers.map(client => client.user.id))]
  for (let i = 0; i < senderCount; i++) {
    const active = await open('alice', i % 2, { onReceipt, receiptOnly: true })
    senders.push(active)
    if (i === 0) {
      for (const id of memberIds) await ensureFriendship(active, receivers.find(client => client.user.id === id))
    }
    conversations.push(await active.api('groups', 'POST', {
      name: `${run} ${i}`, memberIds, clientRequestId: randomUUID(),
    }))
  }
  sender = senders[0]
  // Cap login concurrency; each is a distinct authenticated device, not 498 anonymous TCP sockets.
  for (let offset = senderCount + receiverCount; offset < connections; offset += 8) {
    await Promise.all(Array.from({ length: Math.min(8, connections - offset) },
      (_, i) => open('carol', (offset + i) % 2, { idle: true })))
    if (offset % 80 === 2) console.log(`authenticated ${Math.min(offset + 8, connections)}/${connections}`)
  }
  const initial = await Promise.all([sender.api('metrics'), receiver.api('metrics')])
  assert.equal(initial.reduce((n, m) => n + m.authenticatedConnections, 0), connections)
  assert(initial.every(m => m.mqReady && m.gateway.directoryFresh))
  console.log(`START connections=${connections} senders=${senderCount} receivers=${receiverCount} groupMembers=${memberIds.length + 1} logicalMessagesPerSecond=${rate} durationSeconds=${seconds}`)
  const total = seconds * rate
  const start = performance.now()
  let nextSample = 0
  for (let i = 0; i < total; i++) {
    const wait = start + i * 1000 / rate - performance.now()
    if (wait > 0) await sleep(wait)
    const id = randomUUID()
    starts.set(id, performance.now())
    const index = i % senderCount
    senders[index].send(conversations[index].id, `${run} ${i}`, id)
    generated++
    peakPending = Math.max(peakPending, generated - receiptCount())
    if (performance.now() - start >= nextSample) {
      nextSample += Math.min(30000, Math.max(5000, seconds * 200))
      const pair = await Promise.all([sender.api('metrics'), receiver.api('metrics')])
      const sample = { elapsedSeconds: (performance.now() - start) / 1000, generated,
        receipts: receiptCount(), realTimeUnique: receivedIds.size,
        receiverCounts: byReceiver.map(ids => ids.size), metrics: pair }
      samples.push(sample)
      console.log(JSON.stringify({ elapsedSeconds: Math.floor(sample.elapsedSeconds), generated,
        receipts: sample.receipts, received: sample.realTimeUnique, p99Ms: quantile(deliveryMs, 0.99) }))
    }
  }
  const windowRemaining = start + seconds * 1000 - performance.now()
  if (windowRemaining > 0) await sleep(windowRemaining)
  const sendDurationSeconds = (performance.now() - start) / 1000
  await until(() => receiptCount() + errorCount() === total, 120000, 'all sends resolved')
  // Measure realtime before sync; a recovered missing notification must not be labelled realtime.
  const drainStarted = performance.now()
  await until(() => byReceiver.every(ids => ids.size === total), 60000, 'realtime drain for every receiver').catch(() => {})
  const realtimeDrainSeconds = (performance.now() - drainStarted) / 1000
  const realtimeBeforeSync = receivedIds.size
  const receiverCountsBeforeSync = byReceiver.map(ids => ids.size)
  const deviceDeliveries = receiverCountsBeforeSync.reduce((sum, count) => sum + count, 0)
  const recovered = { messages: [], pages: 0 }
  for (const conversation of conversations) {
    const page = await receiver.sync(conversation, '0')
    recovered.messages.push(...page.messages)
    recovered.pages += page.pages
  }
  const expected = new Set(starts.keys())
  const saved = recovered.messages.filter(m => expected.has(m.clientMessageId))
  const savedUnique = new Set(saved.map(m => m.clientMessageId)).size
  disconnected = clients.filter(client => !client.client.connected).length
  const final = await Promise.all([sender.api('metrics'), receiver.api('metrics')])
  const actualSendRate = generated / sendDurationSeconds
  const receiverP99Ms = receiverLatency.map(values => quantile(values, 0.99))
  const criteria = {
    allSendsSaved: savedUnique === total && receiptCount() === total && errorCount() === 0,
    allRealtimeDelivered: receiverCountsBeforeSync.every(count => count === total),
    connectionsSustained: disconnected === 0
      && final.reduce((sum, m) => sum + m.authenticatedConnections, 0) === connections
      && samples.every(s => s.metrics.reduce((sum, m) => sum + m.authenticatedConnections, 0) === connections),
    rateWithinFivePercent: Math.abs(actualSendRate - rate) / rate <= 0.05,
    ...(latencyTargetMs ? { realtimeLatencyTarget: receiverP99Ms.every(value => value !== null && value <= latencyTargetMs) } : {}),
  }
  result = {
    status: Object.values(criteria).every(Boolean) ? 'PASS' : 'FAIL', criteria,
    startedWith: connections, activeConnectionsAtEnd: clients.length - disconnected, connectionsByGateway: initial.map(m => m.authenticatedConnections),
    senderCount, receiverCount, receiverUsers, groupMembers: memberIds.length + 1,
    establishedDemoFriendships,
    idleConnections: connections - senderCount - receiverCount, conversationCount: conversations.length,
    configuredRate: rate, configuredSeconds: seconds, logicalMessages: total, generated, sendDurationSeconds,
    actualSendRate, receiptCount: receiptCount(), errors: senders.flatMap(s => [...s.errors.values()]),
    realtimeBeforeSync, receiverCountsBeforeSync, expectedDeviceDeliveries: total * receiverCount,
    deviceDeliveries, realtimeDrainSeconds,
    realtimeFailureRate: (total * receiverCount - deviceDeliveries) / (total * receiverCount),
    syncSavedCount: savedUnique, missingAfterSync: total - savedUnique,
    syncPages: recovered.pages, failureRate: (total - receiptCount()) / total,
    receiptP99Ms: quantile(receiptMs, 0.99), realtimeP50Ms: quantile(deliveryMs, 0.5),
    realtimeP95Ms: quantile(deliveryMs, 0.95), realtimeP99Ms: quantile(deliveryMs, 0.99),
    receiverP99Ms, latencyTargetMs: latencyTargetMs || null,
    realtimeSampleCount: deliveryMs.length, peakPending, final, samples,
    scope: 'Two gateways on this shared Docker Desktop host; aggregate logical send rate; each receiving device must receive every logical message before SQL sync. Latency samples include every unique message/device pair, from Node SEND to that device frame, excluding browser rendering and durable ACK.',
    finishedAt: new Date().toISOString(),
  }
  if (result.status !== 'PASS') process.exitCode = 1
} catch (error) {
  result = { status: 'FAIL', generated, receipts: receiptCount(), errorCount: errorCount(),
    realtimeUnique: receivedIds.size, error: error.stack, samples, finishedAt: new Date().toISOString() }
  process.exitCode = 1
} finally {
  // Retain messages/evidence in SQL, but retire only the groups created by this run.
  await Promise.allSettled(conversations.map((conversation, index) =>
    senders[index].api(`groups/${conversation.id}/dissolve`, 'POST')))
  await Promise.allSettled(clients.map(client => client.close()))
  await writeFile(path.join(directory, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ ...result, samples: undefined, final: undefined }))
}
