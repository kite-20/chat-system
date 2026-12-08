import { chromium, expect, request } from '@playwright/test'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { mkdir, open, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { deliveryEvidence, connectionEvidence } from './load-evidence.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const base = 'http://127.0.0.1:5180'
const evidence = process.env.CHAT_EVIDENCE_DIR
if (!evidence) throw new Error('Run scripts/verify-round6.ps1.')
const full = process.env.CHAT_LOAD_MODE === 'Full'
const capacity = process.env.CHAT_LOAD_MODE === 'Capacity'
const configuration = full
  ? { connections: 500, rate: 100, seconds: 1800, rampSeconds: 400 }
  : capacity ? { connections: 500, rate: 100, seconds: 60, rampSeconds: 400 }
  : { connections: 20, rate: 5, seconds: 12, rampSeconds: 60 }
const expectedCount = configuration.rate * configuration.seconds
const compose = ['compose', '--env-file', path.join(root, '.tools/stack.env'), '-f', path.join(root, 'deploy/stack-compose.yaml')]
const headers = { 'X-Requested-With': 'fetch', Origin: base }
const asyncExec = promisify(execFile)
const options = { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 64 * 1024 * 1024 }
const docker = (...args) => execFileSync('docker', [...compose, ...args], options).trim()
const dockerAsync = async (...args) => (await asyncExec('docker', [...compose, ...args], options)).stdout.trim()
const sqlArgs = query => ['exec', '-T', 'mysql', 'sh', '-c',
  'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -h 127.0.0.1 -u chat_app -D chat_stack --default-character-set=utf8mb4 --batch --skip-column-names --raw -e "$1"',
  'sh', query]
const sql = query => docker(...sqlArgs(query))
function digest() {
  return createHash('sha256').update(sql(`SELECT id,SHA2(CAST(JSON_ARRAY(id,username,password_hash,nickname,created_at) AS CHAR),256) FROM users ORDER BY id;
    SELECT id,SHA2(CAST(JSON_ARRAY(id,conversation_id,seq,sender_id,client_message_id,payload_hash,content,created_at) AS CHAR),256) FROM messages ORDER BY id;`)).digest('hex')
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function bounded(operation, description) {
  let timer
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${description} exceeded 30 seconds`)), 30000)
    })])
  } finally { clearTimeout(timer) }
}
const ids = [], contexts = [], routes = [], resourceSamples = [], outboxSamples = []
const prefix = `r6_${Date.now()}`
const names = ['s', 'r', 'i'].map(role => `${prefix}${role}`)
const result = { passed: false, startedAt: new Date().toISOString(), configuration,
  topology: '1 sender + 1 real Edge/IndexedDB receiver + authenticated idle devices on a third group-member account',
  dedicatedFourCoreEightGbHost: false, pageErrors: [], monitorErrors: [] }
let browser, receiver, conversation, original, load, loadDone, loadLog, services, serviceLog, receiverInfo
let startingLogAt, testDataCleaned = false, dataPreserved = false
let spawnError
const observedIds = new Set()
async function readStamp(name) {
  try { return JSON.parse(await readFile(path.join(evidence, `${name}.json`), 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

async function stop(child, done) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  if (process.platform === 'win32') {
    // Terminate the owned PowerShell/Maven/Java tree, not just its parent shell.
    await asyncExec('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], options)
  } else child.kill()
  if (done) await done
}
async function snapshot() {
  return receiver.evaluate(id => new Promise((resolve, reject) => {
    const request = indexedDB.open('chujian-cache-v1', 1)
    request.onerror = () => reject(request.error?.message)
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction('conversations'), query = tx.objectStore('conversations').getAll()
      let row
      query.onsuccess = () => { row = query.result.find(item => item.conversation.id === id) }
      tx.oncomplete = () => { db.close(); resolve(row && { cursor: row.cursor, ids: row.messages.map(message => message.id) }) }
      tx.onabort = () => { db.close(); reject(tx.error?.message) }
    }
  }), conversation)
}
async function sample() {
  try {
    const status = JSON.parse(await dockerAsync('exec', '-T', 'backend', 'cat', '/app/run/route-status.json'))
    const at = Date.now(), statusAt = Date.parse(status.checkedAt)
    routes.push({ at, sourceAt: status.checkedAt, fresh: Math.abs(at - statusAt) < 25000,
      count: status.localConnections.filter(row => ids.includes(String(row.userId))).length })
    if (conversation) {
      const rows = await dockerAsync(...sqlArgs(`SELECT e.status,COUNT(*),COALESCE(MAX(TIMESTAMPDIFF(MICROSECOND,e.created_at,CURRENT_TIMESTAMP(6)))/1000,0)
        FROM outbox_events e JOIN messages m ON m.id=e.message_id
        WHERE m.conversation_id=${conversation} GROUP BY e.status`))
      outboxSamples.push({ at: new Date().toISOString(), states: rows.split('\n').filter(Boolean).map(row => {
        const [status, count, oldestAgeMs] = row.split('\t')
        return { status, count: Number(count), oldestAgeMs: Number(oldestAgeMs) }
      }) })
    }
    const containers = docker('ps', '-q').split(/\s+/).filter(Boolean)
    const { stdout } = await asyncExec('docker', ['stats', '--no-stream', '--format', '{{json .}}', ...containers], options)
    resourceSamples.push({ at: new Date().toISOString(), containers: stdout.trim().split('\n').filter(Boolean).map(row => JSON.parse(row)) })
    console.log(JSON.stringify({ at: new Date(at).toISOString(), connections: routes.at(-1).count,
      receivedUnique: observedIds.size, fresh: routes.at(-1).fresh }))
  } catch (error) { result.monitorErrors.push({ at: new Date().toISOString(), error: error.message }) }
}

try {
  await mkdir(evidence, { recursive: true })
  startingLogAt = new Date().toISOString()
  await expect.poll(async () => {
    try { return (await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(3000) })).ok } catch { return false }
  }, { timeout: 60000 }).toBe(true)
  original = digest()
  for (const name of names) {
    sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'Round6 load fixture' FROM users WHERE username='alice'`)
    const id = sql(`SELECT id FROM users WHERE username='${name}'`)
    if (!/^\d+$/.test(id)) throw new Error('Cannot create isolated fixture')
    ids.push(id)
  }
  const links = ids.flatMap(from => ids.filter(to => to !== from).map(to => `(${from},${to})`))
  sql(`INSERT INTO friendships(user_id,friend_id) VALUES ${links.join(',')}`)
  const sender = await request.newContext({ baseURL: base, extraHTTPHeaders: headers })
  contexts.push(sender)
  expect((await sender.post('/api/auth/login', { data: { username: names[0], password: 'ChatDemo!2026',
    clientDeviceKey: randomUUID(), deviceName: 'Round6 setup' } })).status()).toBe(200)
  const created = await sender.post('/api/groups', { data: { name: prefix, memberIds: ids.slice(1), clientRequestId: randomUUID() } })
  expect(created.status()).toBe(200)
  conversation = (await created.json()).id
  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  receiver = await context.newPage()
  receiver.on('pageerror', error => result.pageErrors.push(error.message))
  receiver.on('websocket', socket => socket.on('framereceived', frame => {
    for (const part of String(frame.payload).split('\0')) {
      if (!part.trimStart().startsWith('MESSAGE\n')) continue
      try {
        const body = JSON.parse(part.slice(part.indexOf('\n\n') + 2))
        if (body.conversationId === conversation && body.id) observedIds.add(body.id)
      } catch {}
    }
  }))
  await receiver.goto(base)
  await receiver.getByLabel('账号', { exact: true }).fill(names[1])
  await receiver.getByLabel('密码', { exact: true }).fill('ChatDemo!2026')
  await receiver.getByRole('button', { name: '登录', exact: true }).click()
  await expect(receiver.locator(`[data-conversation-id="${conversation}"]`)).toBeVisible()
  await receiver.locator(`[data-conversation-id="${conversation}"]`).click()
  await expect(receiver.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect(receiver.locator('.sync-banner')).toHaveAttribute('data-sync-state', 'idle', { timeout: 20000 })
  receiverInfo = await (await context.request.get(`${base}/api/auth/me`)).json()
  const ackQuery = `SELECT ack_seq FROM device_sync_generations WHERE user_id=${ids[1]} AND device_id='${receiverInfo.deviceId}'
    AND login_id='${receiverInfo.loginId}' AND conversation_id=${conversation} AND active=TRUE`
  await expect.poll(() => sql(ackQuery), { timeout: 20000 }).toBe('0')
  serviceLog = await open(path.join(evidence, 'backend.log'), 'w')
  services = spawn('docker', [...compose, 'logs', '--no-color', '--follow', '--since', startingLogAt, 'backend'],
    { cwd: root, windowsHide: true, stdio: ['ignore', serviceLog.fd, serviceLog.fd] })
  const serviceDone = once(services, 'exit')
  services.on('error', () => {})
  // The backend's monotonic clock supplies latency. No host/browser clock subtraction is used.
  loadLog = await open(path.join(evidence, 'gatling-runner.log'), 'w')
  load = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/run-stack-load.ps1')],
    { cwd: root, windowsHide: true, stdio: ['ignore', loadLog.fd, loadLog.fd], env: {
      ...process.env, CHAT_LOAD_USER: names[0], CHAT_LOAD_IDLE_USER: names[2], CHAT_LOAD_PASSWORD: 'ChatDemo!2026',
      CHAT_LOAD_CONVERSATION: conversation, CHAT_LOAD_CONNECTIONS: String(configuration.connections),
      CHAT_LOAD_SECONDS: String(configuration.seconds), CHAT_LOAD_RATE: String(configuration.rate),
      CHAT_LOAD_RAMP_SECONDS: String(configuration.rampSeconds),
    } })
  loadDone = once(load, 'exit').then(([code]) => code)
  load.on('error', error => { spawnError = error })
  // Attach rejection handlers immediately; spawn failure is reported through the awaited result.
  loadDone.catch(() => {})
  serviceDone.catch(() => {})
  const loadLaunchedAt = Date.now()
  const deadline = loadLaunchedAt + (2 * configuration.rampSeconds + configuration.seconds + 240) * 1000
  let lostSamples = 0
  while (load.exitCode === null && load.signalCode === null && Date.now() < deadline) {
    if (spawnError) throw spawnError
    await sample()
    const start = await readStamp('workload-start')
    const finished = await readStamp('workload-finished')
    const last = routes.at(-1)
    // Require two fresh observations well after ramp-up before aborting a lost connection run.
    lostSamples = start && !finished && last?.fresh && Date.parse(last.sourceAt) > Date.parse(start.at) + 15000 &&
      last.count !== configuration.connections ? lostSamples + 1 : 0
    if (lostSamples >= 2 || await readStamp('workload-failed')) {
      result.workloadAbortReason = lostSamples >= 2 ? 'Sustained authenticated connection loss' : 'Sender WebSocket failed'
      break
    }
    if (!start && Date.now() > loadLaunchedAt + (configuration.rampSeconds + 120) * 1000) {
      result.workloadAbortReason = 'Sender did not start after ramp-up'
      break
    }
    await sleep(5000)
  }
  if (Date.now() >= deadline) result.workloadAbortReason = 'Load runner exceeded deadline'
  if (result.workloadAbortReason) await stop(load, loadDone)
  result.gatlingExitCode = await loadDone
  await sample()
  // Retain a partial result on failure instead of reporting only an assertion exception.
  const expected = sql(`SELECT id FROM messages WHERE conversation_id=${conversation} ORDER BY seq`).split('\n').filter(Boolean)
  result.databaseMessages = expected.length
  result.ackSeq = sql(ackQuery)
  let cache
  try { cache = await bounded(snapshot(), 'Browser cache snapshot') }
  catch (error) { result.browserSnapshotError = error.message }
  result.committedBrowserMessages = cache?.ids.length || 0
  result.webSocketMessages = observedIds.size
  await stop(services, serviceDone)
  await serviceLog.close(); serviceLog = null
  const log = await readFile(path.join(evidence, 'backend.log'), 'utf8')
  const ack = deliveryEvidence(log, conversation, expected, receiverInfo.deviceId)
  await writeFile(path.join(evidence, 'ack-samples.json'), JSON.stringify(ack.samples))
  result.ackEvidence = { ...ack, samples: undefined }
  const start = await readStamp('workload-start')
  const end = await readStamp('workload-finished')
  const elapsed = start && end ? (Date.parse(end.at) - Date.parse(start.at)) / 1000 : null
  result.loadElapsedSeconds = elapsed
  result.actualSendRate = elapsed ? expectedCount / elapsed : null
  result.connections = connectionEvidence(routes, start ? Date.parse(start.at) : NaN,
    end ? Date.parse(end.at) : NaN, configuration.connections)
  result.dataMatches = JSON.stringify(cache?.ids) === JSON.stringify(expected) &&
    JSON.stringify([...observedIds].sort()) === JSON.stringify([...expected].sort()) && cache?.cursor === String(expectedCount)
  result.functionalPassed = !result.workloadAbortReason && elapsed !== null &&
    result.gatlingExitCode === 0 && expected.length === expectedCount &&
    result.ackSeq === String(expectedCount) && ack.complete && result.connections.complete && result.dataMatches &&
    result.pageErrors.length === 0 && result.monitorErrors.length === 0 &&
    elapsed >= configuration.seconds - 1 && elapsed <= configuration.seconds * 1.05
  result.latencyTargetMet = ack.complete && ack.milliseconds.p99 <= 180
  result.targetWorkloadVerified = full && result.functionalPassed
  result.resumeBenchmarkClaimVerified = false
  result.definition = 'Complete WebSocket text frame accepted by Netty inbox to first non-sender device ACK transaction commit, including inbox wait, STOMP decoding, and real IndexedDB commit. No warmup samples removed.'
  result.limitations = ['The host is shared; aggregate container quotas do not prove a dedicated 4-core/8GB machine.',
    'Only one receiving device is an active browser. Idle authenticated devices do not simulate 500 active chatters.',
    'Timing begins after WebSocket frame aggregation; network ingress and earlier WebSocket/STOMP fragments are excluded. Split STOMP messages use the completing WebSocket frame arrival.']
  await bounded(receiver.screenshot({ path: path.join(evidence, 'receiver-desktop.png'), fullPage: false }),
    'Browser screenshot')
  result.passed = result.functionalPassed && (!full || result.latencyTargetMet)
  if (!result.functionalPassed || (full && !result.latencyTargetMet)) process.exitCode = 1
} catch (error) {
  result.error = error.stack
  process.exitCode = 1
} finally {
  try { await stop(load, loadDone) } catch (error) { result.loadStopError = error.message; result.passed = false }
  for (const close of [
    () => browser?.close(), ...contexts.map(context => () => context.dispose()),
    () => stop(services), () => loadLog?.close(), () => serviceLog?.close(),
  ]) {
    try { await close() } catch (error) {
      (result.teardownErrors ||= []).push(error.message); result.passed = false
    }
  }
  try {
    if (conversation) {
      // This newly created group must still contain only fixture users before destructive cleanup.
      expect(sql(`SELECT COUNT(*) FROM conversation_members WHERE conversation_id=${conversation} AND user_id NOT IN (${ids.join(',')})`)).toBe('0')
      sql(`DELETE FROM messages WHERE conversation_id=${conversation}; DELETE FROM conversation_members WHERE conversation_id=${conversation};
        DELETE FROM conversations WHERE id=${conversation}`)
    }
    if (ids.length) {
      const all = ids.join(',')
      sql(`DELETE FROM friendships WHERE user_id IN (${all}) OR friend_id IN (${all});
        DELETE FROM friend_requests WHERE from_user_id IN (${all}) OR to_user_id IN (${all});
        DELETE FROM websocket_tickets WHERE user_id IN (${all}); DELETE FROM login_sessions WHERE user_id IN (${all});
        DELETE FROM users WHERE id IN (${all})`)
    }
    testDataCleaned = true
    dataPreserved = original !== undefined && digest() === original
  } catch (error) { result.cleanupError = error.stack }
  result.temporaryDataCleaned = testDataCleaned
  result.originalDataPreserved = dataPreserved
  result.passed = result.passed && testDataCleaned && dataPreserved
  if (!result.passed) process.exitCode = 1
  result.finishedAt = new Date().toISOString()
  await mkdir(evidence, { recursive: true })
  await writeFile(path.join(evidence, 'routes.json'), JSON.stringify(routes))
  await writeFile(path.join(evidence, 'resources.json'), JSON.stringify(resourceSamples))
  await writeFile(path.join(evidence, 'outbox.json'), JSON.stringify(outboxSamples))
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
}
