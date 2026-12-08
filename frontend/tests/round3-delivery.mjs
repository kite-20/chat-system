import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, open } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const base = 'http://127.0.0.1:5173'
const evidence = evidenceDirectory
const run = `r3_${Date.now()}`
const names = [`${run}a`, `${run}b`]
const userIds = []
const messages = Number(process.env.CHAT_LOAD_MESSAGES || 60)
const rate = Number(process.env.CHAT_LOAD_RATE || 5)
const idle = Number(process.env.CHAT_LOAD_IDLE || 18)
const phases = process.env.CHAT_LOAD_PHASES === 'true'
const env = { ...process.env, SPRING_PROFILES_ACTIVE: 'local', APP_DELIVERY_METRICS_ENABLED: 'true' }
if (process.env.CHAT_OUTBOX_POLL_MS) env.APP_OUTBOX_POLL_MS = process.env.CHAT_OUTBOX_POLL_MS
for (const line of (await readFile(path.join(root, '.tools/database.env'), 'utf8')).split(/\r?\n/)) {
  const match = /^([A-Z_]+)=(.+)$/.exec(line)
  if (match) env[match[1]] = match[2]
}
const compose = ['compose', '--env-file', path.join(root, '.tools/database.env'), '-f', path.join(root, 'deploy/compose.yaml')]
function sql(query) {
  return execFileSync('docker', [...compose, 'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names --raw -e "$1"', 'sh', query],
  { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim()
}
async function ready(url) {
  await expect.poll(async () => {
    try { return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok } catch { return false }
  }, { timeout: 45000 }).toBe(true)
}
async function stop(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    child.kill()
    await exited
  }
}
async function login(page, username) {
  await page.goto(base)
  await page.getByLabel('账号', { exact: true }).fill(username)
  await page.getByLabel('密码', { exact: true }).fill('ChatDemo!2026')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
}
let backend, vite, browser, log, load, loadLog, conversation, receiver, senderContext
const result = { passed: false, run, messages, ratePerSecond: rate, idleConnections: idle, pageErrors: [], routes: [], webSocketMessageIds: [] }
try {
  for (const url of [base, 'http://127.0.0.1:8080/api/health']) {
    let active = false
    try { await fetch(url); active = true } catch {}
    if (active) throw new Error('Stop managed Java/frontend services before verification')
  }
  await mkdir(evidence, { recursive: true })
  log = await open(path.join(evidence, 'services.log'), 'w')
  backend = spawn(javaExe, ['-jar', path.join(root, 'backend/target/chat-backend-0.0.1-SNAPSHOT.jar')],
    { cwd: root, env, stdio: ['ignore', log.fd, log.fd], windowsHide: true })
  vite = spawn(process.execPath, [path.join(root, 'frontend/node_modules/vite/bin/vite.js')],
    { cwd: path.join(root, 'frontend'), env, stdio: ['ignore', log.fd, log.fd], windowsHide: true })
  await Promise.all([ready(base), ready('http://127.0.0.1:8080/api/health')])
  for (const name of names) {
    sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'Round3 verification' FROM users WHERE username='alice'`)
    userIds.push(sql(`SELECT id FROM users WHERE username='${name}'`))
  }
  sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${userIds[0]},${userIds[1]}),(${userIds[1]},${userIds[0]})`)
  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  senderContext = await browser.newContext()
  const loginResponse = await senderContext.request.post(`${base}/api/auth/login`, {
    headers: { 'X-Requested-With': 'fetch' },
    data: { username: names[0], password: 'ChatDemo!2026', clientDeviceKey: randomUUID(), deviceName: 'Round3 setup' },
  })
  expect(loginResponse.status()).toBe(200)
  const direct = await senderContext.request.post(`${base}/api/friends/${userIds[1]}/conversation`, {
    headers: { 'X-Requested-With': 'fetch' },
  })
  expect(direct.status()).toBe(200)
  conversation = (await direct.json()).id
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  if (phases) await context.addInitScript(() => {
    // Test-only clocks stay in this page; no subtraction between browser and server clocks.
    const timings = new Map()
    window.round4Timings = timings
    const NativeWebSocket = window.WebSocket
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        const socket = Reflect.construct(target, args)
        socket.addEventListener('message', event => {
          for (const frame of String(event.data).split('\0')) {
            if (!frame.trimStart().startsWith('MESSAGE\n')) continue
            try {
              const body = JSON.parse(frame.slice(frame.indexOf('\n\n') + 2))
              if (body.id) {
                const timing = timings.get(body.id) || { id: body.id, conversationId: body.conversationId, seq: body.seq }
                if (timing.received === undefined) timing.received = performance.now()
                timings.set(body.id, timing)
              }
            } catch {}
          }
        })
        return socket
      },
    })
    const nativePut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      const request = nativePut.call(this, value, ...args)
      if (this.name === 'conversations' && value?.messages) {
        const messages = value.messages.map(message => ({ id: message.id, conversationId: message.conversationId, seq: message.seq }))
        this.transaction.addEventListener('complete', () => {
          const committed = performance.now()
          for (const message of messages) {
            const timing = timings.get(message.id) || message
            if (timing.committed === undefined) timing.committed = committed
            timings.set(message.id, timing)
          }
        }, { once: true })
      }
      return request
    }
    const nativeFetch = window.fetch
    window.fetch = async function (url, options) {
      let covered = []
      if (String(url).includes('/device-sync/ack') && options?.body) {
        const body = JSON.parse(options.body), match = /conversations\/(\d+)/.exec(String(url))
        const started = performance.now()
        covered = [...timings.values()].filter(timing => timing.conversationId === match?.[1] &&
          BigInt(timing.seq) <= BigInt(body.throughSeq) && timing.committed !== undefined && timing.ackStarted === undefined)
        for (const timing of covered) timing.ackStarted = started
      }
      const response = await nativeFetch.call(this, url, options)
      if (response.ok) for (const timing of covered) timing.ackResponse = performance.now()
      return response
    }
  })
  const page = await context.newPage()
  page.on('pageerror', error => result.pageErrors.push(error.message))
  page.on('websocket', socket => socket.on('framereceived', frame => {
    for (const part of String(frame.payload).split('\0')) {
      if (!part.trimStart().startsWith('MESSAGE\n')) continue
      try {
        const body = JSON.parse(part.slice(part.indexOf('\n\n') + 2))
        if (body.conversationId === conversation && body.id) result.webSocketMessageIds.push(body.id)
      } catch {}
    }
  }))
  await login(page, names[1])
  receiver = await (await context.request.get(`${base}/api/auth/me`)).json()
  await page.locator(`[data-conversation-id="${conversation}"]`).click()
  await expect(page.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 15000 })
  const ackSql = `SELECT ack_seq FROM device_sync_generations WHERE user_id=${userIds[1]} AND device_id='${receiver.deviceId}' AND conversation_id=${conversation} AND active=TRUE`
  await expect.poll(() => sql(ackSql), { timeout: 20000 }).toBe('0')
  console.log('Receiver ready: real browser, empty conversation, ACK baseline zero')
  loadLog = await open(path.join(evidence, 'gatling-runner.log'), 'w')
  load = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(root, 'scripts/run-round3-load.ps1'), '-User', names[0], '-Conversation', conversation,
    '-Idle', String(idle), '-Messages', String(messages), '-Rate', String(rate),
    '-EvidenceRoot', path.relative(root, evidence)],
  { cwd: root, env: { ...env, CHAT_LOAD_PASSWORD: 'ChatDemo!2026' }, stdio: ['ignore', loadLog.fd, loadLog.fd], windowsHide: true })
  const done = once(load, 'exit').then(([code]) => code)
  const workloadTimeout = (messages / rate + 150) * 1000
  const deadline = Date.now() + workloadTimeout
  while (load.exitCode === null && load.signalCode === null && Date.now() < deadline) {
    try {
      const routes = JSON.parse(await readFile(path.join(root, '.tools/run/route-status.json'), 'utf8'))
      const count = routes.localConnections.filter(row => userIds.includes(String(row.userId))).length
      result.routes.push({ checkedAt: routes.checkedAt, count })
    } catch {}
    await page.waitForTimeout(1000)
  }
  if (Date.now() >= deadline) throw new Error('Gatling smoke exceeded deadline')
  expect(await done).toBe(0)
  expect(Math.max(...result.routes.map(row => row.count))).toBe(idle + 2)
  await expect.poll(() => sql(`SELECT COUNT(*) FROM messages WHERE conversation_id=${conversation}`), { timeout: 30000 }).toBe(String(messages))
  await expect.poll(() => sql(ackSql), { timeout: 30000 }).toBe(String(messages))
  const expected = sql(`SELECT id FROM messages WHERE conversation_id=${conversation} ORDER BY seq`).split('\n')
  expect([...new Set(result.webSocketMessageIds)].sort()).toEqual([...expected].sort())
  const snapshot = await page.evaluate(id => new Promise((resolve, reject) => {
    const request = indexedDB.open('chujian-cache-v1', 1)
    request.onerror = () => reject(request.error?.message)
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction('conversations'), query = tx.objectStore('conversations').getAll()
      let rows
      query.onsuccess = () => { rows = query.result }
      tx.oncomplete = () => { db.close(); resolve(rows.find(row => row.conversation.id === id)) }
      tx.onerror = () => reject(tx.error?.message)
    }
  }), conversation)
  expect(snapshot.messages.map(message => message.id)).toEqual(expected)
  expect(snapshot.cursor).toBe(String(messages))
  const serviceLog = await readFile(path.join(evidence, 'services.log'), 'utf8')
  const samples = [...serviceLog.matchAll(/DELIVERY_ACK messageId=(\d+) conversationId=(\d+) seq=(\d+) receiverDevice=([a-f0-9-]+) receiveToAckMs=([\d.]+)/g)]
    .filter(match => match[2] === conversation)
    .map(match => ({ messageId: match[1], seq: match[3], receiverDevice: match[4], milliseconds: Number(match[5]) }))
  expect(samples.map(sample => sample.messageId).sort()).toEqual([...expected].sort())
  expect(samples.every(sample => sample.receiverDevice === receiver.deviceId)).toBe(true)
  expect(serviceLog.includes('DELIVERY_METRICS_DROPPED')).toBe(false)
  expect(result.pageErrors).toEqual([])
  const values = samples.map(sample => sample.milliseconds).sort((a, b) => a - b)
  const percentile = p => values[Math.ceil(values.length * p) - 1]
  Object.assign(result, {
    passed: true, peakAuthenticatedConnections: Math.max(...result.routes.map(row => row.count)),
    databaseMessages: expected.length, committedBrowserMessages: snapshot.messages.length,
    ackSeq: snapshot.cursor, ackSamples: samples.length,
    milliseconds: { min: values[0], p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: values.at(-1) },
    definition: 'Decoded STOMP SEND interceptor entry to first non-sender device ACK transaction commit; includes IndexedDB commit. No warmup excluded.',
    limitation: 'Small local smoke run with one active browser receiver. Not the fixed 4-core/8GB Docker benchmark.',
  })
  if (phases) {
    const delta = (end, start) => end === 'null' || start === 'null' ? null : Number(end) - Number(start)
    const detailed = [...serviceLog.matchAll(/DELIVERY_ACK messageId=(\d+) conversationId=(\d+)[^\r\n]*receiveToAckMs=([\d.]+) commitMs=([\d.]+|null) dispatchMs=([\d.]+|null) consumeMs=([\d.]+|null) pushMs=([\d.]+|null)/g)]
      .filter(match => match[2] === conversation)
      .map(match => ({
        messageId: match[1], receiveToCommitMs: delta(match[4], '0'),
        commitToDispatchMs: delta(match[5], match[4]),
        dispatchToConsumeMs: delta(match[6], match[5]),
        consumeToPushMs: delta(match[7], match[6]),
        pushToAckMs: delta(match[3], match[7]),
      }))
    expect(detailed).toHaveLength(messages)
    expect(detailed.every(sample => Object.entries(sample).every(([key, value]) => key === 'messageId' || value === null || Number.isFinite(value)))).toBe(true)
    const browserTimings = await page.evaluate(() => [...window.round4Timings.values()])
    const browserSamples = browserTimings.filter(timing => timing.conversationId === conversation).map(timing => ({
      messageId: timing.id, cacheBeforeWebSocket: timing.committed < timing.received,
      receiveToCacheMs: timing.committed - timing.received,
      cacheToAckRequestMs: timing.ackStarted - timing.committed,
      ackHttpMs: timing.ackResponse - timing.ackStarted,
    }))
    expect(browserSamples.map(sample => sample.messageId).sort()).toEqual([...expected].sort())
    expect(browserSamples.every(sample => Number.isFinite(sample.receiveToCacheMs) &&
      Number.isFinite(sample.cacheToAckRequestMs) && sample.cacheToAckRequestMs >= 0 &&
      Number.isFinite(sample.ackHttpMs) && sample.ackHttpMs >= 0)).toBe(true)
    const stats = list => {
      const sorted = [...list].sort((a, b) => a - b)
      return { count: sorted.length, p50: sorted[Math.ceil(sorted.length * 0.5) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
        p99: sorted[Math.ceil(sorted.length * 0.99) - 1], max: sorted.at(-1) }
    }
    result.serverPhases = Object.fromEntries(Object.keys(detailed[0]).filter(key => key !== 'messageId')
      .map(key => [key, stats(detailed.map(sample => sample[key]).filter(value => value !== null))]))
    result.incompleteServerPaths = detailed.filter(sample => Object.values(sample).includes(null)).length
    result.cacheBeforeWebSocket = browserSamples.filter(sample => sample.cacheBeforeWebSocket).length
    result.browserPhases = Object.fromEntries(Object.keys(browserSamples[0]).filter(key => key !== 'messageId' && key !== 'cacheBeforeWebSocket')
      .map(key => [key, stats(browserSamples.map(sample => sample[key]))]))
    await writeFile(path.join(evidence, 'phase-samples.json'), JSON.stringify({ server: detailed, browser: browserSamples }, null, 2))
  }
  await writeFile(path.join(evidence, 'ack-samples.json'), JSON.stringify(samples, null, 2))
  await page.screenshot({ path: path.join(evidence, 'receiver-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: path.join(evidence, 'receiver-mobile.png'), fullPage: true })
  console.log(JSON.stringify({ passed: true, ...result.milliseconds, ackSamples: samples.length, connections: result.peakAuthenticatedConnections }))
} catch (error) {
  result.error = String(error.stack || error)
  process.exitCode = 1
  console.error(result.error)
} finally {
  await stop(load)
  await browser?.close()
  await stop(backend)
  await stop(vite)
  await loadLog?.close()
  await log?.close()
  // Restrict cleanup to the two accounts and conversation this exact run created.
  try {
    if (conversation) {
      sql(`DELETE FROM messages WHERE conversation_id=${conversation}`)
      sql(`DELETE FROM conversation_members WHERE conversation_id=${conversation}`)
      sql(`DELETE FROM conversations WHERE id=${conversation}`)
    }
    for (const id of userIds) {
      sql(`DELETE FROM friendships WHERE user_id=${id} OR friend_id=${id}`)
      sql(`DELETE FROM websocket_tickets WHERE user_id=${id}`)
      sql(`DELETE FROM login_sessions WHERE user_id=${id}`)
      sql(`DELETE FROM users WHERE id=${id}`)
    }
    result.temporaryDataCleaned = true
  } catch (error) { result.cleanupError = String(error); result.passed = false; process.exitCode = 1 }
  result.finishedAt = new Date().toISOString()
  await mkdir(evidence, { recursive: true })
  await writeFile(path.join(evidence, 'round3-delivery-result.json'), JSON.stringify(result, null, 2))
}
