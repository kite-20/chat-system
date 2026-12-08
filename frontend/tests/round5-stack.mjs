import { chromium, expect } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const base = 'http://127.0.0.1:5180'
const evidence = process.env.CHAT_EVIDENCE_DIR || path.join(root, 'docs/evidence/round5-docker-2026-11-16', `browser-${Date.now()}`)
const compose = ['compose', '--env-file', path.join(root, '.tools/stack.env'), '-f', path.join(root, 'deploy/stack-compose.yaml')]
const suffix = Date.now(), names = ['a', 'b', 'c'].map(s => `r5_${suffix}${s}`), ids = [], steps = [], pageErrors = []
const frames = new Map(), headers = { 'X-Requested-With': 'fetch', 'Origin': base }
let browser, a1, a2, b, outsider, direct, group, originalDigest, passed = false
const observations = []
const matrix = process.env.CHAT_STACK_ROUNDS !== undefined
const rounds = Number(process.env.CHAT_STACK_ROUNDS || 1)
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 20) throw new Error('CHAT_STACK_ROUNDS must be 1..20')
const duplicateRounds = [], disconnectRounds = []
const networkErrors = []
const persistence = []
function sql(query) {
  return execFileSync('docker', [...compose, 'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -h 127.0.0.1 -u chat_app -D chat_stack --default-character-set=utf8mb4 --batch --skip-column-names --raw -e "$1"', 'sh', query],
  { encoding: 'utf8', windowsHide: true, timeout: 20000 }).trim()
}
function digest() {
  return createHash('sha256').update(sql(`SELECT id,SHA2(CAST(JSON_ARRAY(id,username,password_hash,nickname,created_at) AS CHAR),256) FROM users ORDER BY id;
    SELECT id,SHA2(CAST(JSON_ARRAY(id,conversation_id,seq,sender_id,client_message_id,payload_hash,content,created_at) AS CHAR),256) FROM messages ORDER BY id;`)).digest('hex')
}
async function composeAction(...args) {
  const child = spawn('docker', [...compose, ...args], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', resolve)
  })
  observations.push({ action: args, exitCode: code, output })
  expect(code, output).toBe(0)
}
const api = (ctx, url, method = 'GET', data, extra = {}) =>
  ctx.request.fetch(`${base}/api/${url}`, { method, headers: { ...headers, ...extra }, data })
async function ready() {
  await expect.poll(async () => {
    try { return (await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) })).ok } catch { return false }
  }, { timeout: 90000, intervals: [500, 1000] }).toBe(true)
}
async function login(page, name) {
  await page.goto(base)
  await page.getByLabel('账号', { exact: true }).fill(name)
  await page.getByLabel('密码', { exact: true }).fill('ChatDemo!2026')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
}
async function select(page, id) {
  await page.getByRole('button', { name: '消息', exact: true }).click()
  await expect(page.locator(`[data-conversation-id="${id}"]`)).toBeVisible({ timeout: 15000 })
  await page.locator(`[data-conversation-id="${id}"]`).click()
  await expect(page.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect(page.locator('.sync-banner')).toHaveAttribute('data-sync-state', 'idle', { timeout: 30000 })
}
async function snapshot(page, id) {
  return page.evaluate(id => new Promise((resolve, reject) => {
    const request = indexedDB.open('chujian-cache-v1', 1)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction('conversations'), query = tx.objectStore('conversations').getAll()
      let value
      query.onsuccess = () => { value = query.result.find(row => row.conversation.id === id) }
      tx.oncomplete = () => { db.close(); resolve(value) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), id)
}
const expectedIds = id => sql(`SELECT id FROM messages WHERE conversation_id=${id} ORDER BY seq`).split('\n').filter(Boolean)
async function exact(page, id) {
  await expect.poll(() => page.locator('.message-row[data-message-id]').evaluateAll(rows => rows.map(row => row.dataset.messageId)),
    { timeout: 45000 }).toEqual(expectedIds(id))
}
async function confirmed(page, user, id) {
  const last = sql(`SELECT last_seq FROM conversations WHERE id=${id}`)
  await expect.poll(() => sql(`SELECT ack_seq FROM device_sync_generations WHERE user_id=${user.id}
    AND device_id='${user.deviceId}' AND login_id='${user.loginId}' AND conversation_id=${id} AND active=TRUE`),
  { timeout: 45000 }).toBe(last)
  const disk = await snapshot(page, id)
  expect(disk.cursor).toBe(last)
  expect(disk.messages.map(message => message.id)).toEqual(expectedIds(id))
  return last
}
async function rawConnect(page, ctx) {
  const ticketResponse = await api(ctx, 'ws-tickets', 'POST')
  expect(ticketResponse.status()).toBe(200)
  const { ticket } = await ticketResponse.json()
  const result = await page.evaluate(ticket => new Promise(resolve => {
    if (window.round5Socket?.readyState === WebSocket.OPEN) throw new Error('Raw sender is already connected')
    const ws = new WebSocket(`ws://${location.host}/ws`)
    window.round5Socket = ws
    window.round5Frames = []
    window.round7RawEvents ||= []
    const record = event => window.round7RawEvents.push({ at: new Date().toISOString(), ...event })
    let keepAlive
    ws.onclose = event => {
      clearInterval(keepAlive)
      record({ event: 'close', code: event.code, wasClean: event.wasClean })
    }
    ws.onerror = () => record({ event: 'error' })
    const timer = setTimeout(() => { ws.close(); resolve('TIMEOUT') }, 15000)
    ws.onopen = () => {
      record({ event: 'open' })
      ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nheart-beat:0,0\nx-chat-ticket:${ticket}\n\n\0`)
    }
    ws.onmessage = event => {
      const frame = String(event.data)
      window.round5Frames.push(frame)
      if (frame.startsWith('CONNECTED')) {
        for (const queue of ['ready', 'receipts', 'errors'])
          ws.send(`SUBSCRIBE\ndestination:/user/queue/${queue}\nid:${queue}\n\n\0`)
        ws.send('SEND\ndestination:/app/chat/ready\ncontent-type:application/json\n\n{}\0')
      }
      if (frame.startsWith('ERROR')) record({ event: 'stomp-error' })
      if (frame.includes('"READY"') || frame.startsWith('ERROR')) {
        clearTimeout(timer)
        if (frame.includes('"READY"') && !keepAlive) {
          keepAlive = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN)
              ws.send('SEND\ndestination:/app/chat/ready\ncontent-type:application/json\n\n{}\0')
          }, 5000)
        }
        resolve(frame.includes('"READY"') ? 'READY' : 'ERROR')
      }
    }
  }), ticket)
  expect(result).toBe('READY')
}
async function sendRaw(page, id, count, label, fixedId) {
  const before = Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`))
  await page.evaluate(({ id, count, label, fixedId }) => {
    if (window.round5Socket?.readyState !== WebSocket.OPEN) throw new Error('Raw sender closed before batch')
    for (let i = 0; i < count; i++) window.round5Socket.send(`SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n${
      JSON.stringify({ conversationId: id, clientMessageId: fixedId || crypto.randomUUID(), content: fixedId ? label : `${label} ${i}` })}\0`)
  }, { id, count, label, fixedId })
  await expect.poll(() => Number(sql(`SELECT last_seq FROM conversations WHERE id=${id}`)), { timeout: 60000 })
    .toBe(before + (fixedId ? 1 : count))
}
const say = text => { steps.push(text); console.log(text) }
try {
  await mkdir(evidence, { recursive: true })
  await ready()
  originalDigest = digest()
  for (const name of names) {
    sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'Docker verification' FROM users WHERE username='alice'`)
    ids.push(sql(`SELECT id FROM users WHERE username='${name}'`))
  }
  sql(`INSERT INTO friendships(user_id,friend_id) VALUES(${ids[0]},${ids[1]}),(${ids[1]},${ids[0]})`)
  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const contexts = await Promise.all(names.map(() => browser.newContext({ viewport: { width: 1440, height: 960 } })))
  const secondDevice = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  ;[a1, b, outsider] = await Promise.all(contexts.map(ctx => ctx.newPage()))
  a2 = await secondDevice.newPage()
  for (const [label, page] of [['A1', a1], ['A2', a2], ['B', b], ['C', outsider]]) {
    frames.set(label, [])
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.put
      const pending = new Map()
      window.round6Persistence = { writes: 0, maxPendingPerConversation: 0, aborts: 0 }
      IDBObjectStore.prototype.put = function(value, ...args) {
        if (this.name === 'conversations' && value?.conversation?.id) {
          const id = value.conversation.id, stats = window.round6Persistence
          pending.set(id, (pending.get(id) || 0) + 1)
          stats.writes++
          stats.maxPendingPerConversation = Math.max(stats.maxPendingPerConversation, pending.get(id))
          const settled = () => pending.set(id, pending.get(id) - 1)
          this.transaction.addEventListener('complete', settled, { once: true })
          this.transaction.addEventListener('abort', settled, { once: true })
        }
        const request = original.call(this, value, ...args)
        if (this.name === 'conversations' && window.round6AbortWrites) {
          window.round6Persistence.aborts++
          this.transaction.abort()
        }
        return request
      }
    })
    page.on('pageerror', error => pageErrors.push(error.message))
    page.on('requestfailed', request => networkErrors.push({ label, at: new Date().toISOString(),
      path: new URL(request.url()).pathname, error: request.failure()?.errorText }))
    page.on('websocket', ws => ws.on('framereceived', frame => {
      for (const text of String(frame.payload).split('\0')) {
        if (!text.trimStart().startsWith('MESSAGE\n')) continue
        try { const body = JSON.parse(text.slice(text.indexOf('\n\n') + 2)); if (body.id) frames.get(label).push(body) } catch {}
      }
    }))
  }
  await login(a1, names[0]); await login(a2, names[0]); await login(b, names[1]); await login(outsider, names[2])
  const userA1 = await (await api(contexts[0], 'auth/me')).json()
  const userA2 = await (await api(secondDevice, 'auth/me')).json()
  expect(userA1.deviceId).not.toBe(userA2.deviceId)
  const response = await api(contexts[0], `friends/${ids[1]}/conversation`, 'POST')
  expect(response.status()).toBe(200)
  direct = (await response.json()).id
  const created = await api(contexts[0], 'groups', 'POST', { name: `Docker group ${suffix}`, memberIds: [ids[1]], clientRequestId: randomUUID() })
  expect(created.status()).toBe(200)
  group = (await created.json()).id
  await Promise.all([select(a1, direct), select(a2, direct), select(b, direct)])
  await rawConnect(b, contexts[1])
  for (let round = 1; round <= rounds; round++) {
    const requestId = randomUUID()
    await sendRaw(b, direct, 5, `Docker exact retry ${round}`, requestId)
    await Promise.all([exact(a1, direct), exact(a2, direct)])
    expect(sql(`SELECT COUNT(*) FROM messages WHERE conversation_id=${direct} AND client_message_id='${requestId}'`)).toBe('1')
    for (const label of ['A1', 'A2']) expect(frames.get(label).some(message => message.clientMessageId === requestId)).toBe(true)
    await confirmed(a1, userA1, direct); await confirmed(a2, userA2, direct)
    if (matrix) {
      const messageId = sql(`SELECT id FROM messages WHERE conversation_id=${direct} AND client_message_id='${requestId}'`)
      const eventId = sql(`SELECT id FROM outbox_events WHERE message_id=${messageId}`)
      const consumption = () => sql(`SELECT COUNT(DISTINCT mq_message_id) FROM mq_consumption_attempts
        WHERE event_id=${eventId} AND status='RETURN_SUCCESS'`)
      await expect.poll(() => Number(consumption()), { timeout: 30000 }).toBeGreaterThanOrEqual(1)
      await expect.poll(() => sql(`SELECT status FROM outbox_events WHERE id=${eventId}`),
        { timeout: 30000 }).toBe('PUBLISHED')
      const consumedBefore = Number(consumption())
      // Republish only this fixture event through the real worker, producer, broker and consumer.
      expect(sql(`UPDATE outbox_events SET status='PENDING',available_at=CURRENT_TIMESTAMP(6),lease_token=NULL,lease_until=NULL
        WHERE id=${eventId} AND message_id=${messageId} AND status='PUBLISHED'; SELECT ROW_COUNT()`)).toBe('1')
      await expect.poll(() => Number(consumption()), { timeout: 30000 }).toBeGreaterThan(consumedBefore)
      for (const label of ['A1', 'A2']) {
        await expect.poll(() => frames.get(label).filter(message => message.id === messageId).length,
          { timeout: 30000 }).toBeGreaterThanOrEqual(2)
      }
      await Promise.all([exact(a1, direct), exact(a2, direct)])
      const publications = sql(`SELECT mq_message_id FROM mq_publication_attempts WHERE event_id=${eventId}
        AND status='SEND_OK' ORDER BY id`).split('\n').filter(Boolean)
      expect(new Set(publications).size).toBeGreaterThanOrEqual(2)
      duplicateRounds.push({ round, requestId, messageId, eventId, consumedBefore, consumedAfter: Number(consumption()),
        publications, passed: true })
      console.log(`Duplicate delivery round ${round}/${rounds} passed`)
    }
  }
  expect((await api(contexts[2], `conversations/${direct}/messages`)).status()).toBe(404)
  for (const origin of ['http://127.0.0.1:5173', 'https://other.example'])
    expect((await api(contexts[0], 'ws-tickets', 'POST', undefined, { Origin: origin })).status()).toBe(403)
  expect((await contexts[0].request.post(`${base}/api/ws-tickets`, { headers: { Origin: base } })).status()).toBe(403)
  say('Nginx login and real Netty WebSocket; two devices receive the same ID, five retries save one message; foreign origin and nonmember rejected')

  if (process.env.CHAT_STACK_CACHE_FAILURE === '1') {
    const before = await confirmed(a2, userA2, direct)
    await a2.evaluate(() => { window.round6AbortWrites = true })
    await sendRaw(b, direct, 3, 'Aborted local snapshot')
    await exact(a2, direct)
    await expect.poll(() => a2.evaluate(() => window.round6Persistence.aborts)).toBeGreaterThan(0)
    expect((await snapshot(a2, direct)).cursor).toBe(before)
    expect(sql(`SELECT ack_seq FROM device_sync_generations WHERE user_id=${userA2.id}
      AND device_id='${userA2.deviceId}' AND login_id='${userA2.loginId}' AND conversation_id=${direct} AND active=TRUE`)).toBe(before)
    await a2.evaluate(() => { window.round6AbortWrites = false })
    await a2.getByRole('button', { name: '重试本地保存', exact: true }).click()
    expect(await confirmed(a2, userA2, direct)).toBe(String(Number(before) + 3))
    say('Real IndexedDB abort leaves disk cursor and server ACK unchanged; retry commits all three messages before ACK')
  }

  await Promise.all([select(a1, group), select(a2, group)])
  await sendRaw(b, group, 3, 'Docker group')
  await Promise.all([exact(a1, group), exact(a2, group)])
  await confirmed(a2, userA2, group)
  for (const messageId of expectedIds(group)) {
    for (const label of ['A1', 'A2']) expect(frames.get(label).some(message => message.id === messageId)).toBe(true)
    expect(frames.get('C').some(message => message.id === messageId)).toBe(false)
  }
  expect((await api(contexts[2], `conversations/${group}/messages`)).status()).toBe(404)
  say('Group messages follow real MQ-to-WebSocket delivery on both devices; outsider sees no messages')

  for (let round = 1; round <= rounds; round++) {
    await select(a2, direct)
    const originalCursor = await confirmed(a2, userA2, direct)
    let groupCursor
    if (matrix) {
      await select(a2, group)
      groupCursor = await confirmed(a2, userA2, group)
      await select(a2, direct)
    }
    await secondDevice.setOffline(true)
    await sendRaw(b, direct, 125, `Docker offline ${round}`)
    if (matrix) await sendRaw(b, group, 125, `Docker group offline ${round}`)
    const ackAt = id => sql(`SELECT ack_seq FROM device_sync_generations WHERE user_id=${userA2.id} AND device_id='${userA2.deviceId}'
      AND login_id='${userA2.loginId}' AND conversation_id=${id} AND active=TRUE`)
    expect(ackAt(direct)).toBe(originalCursor)
    if (matrix) expect(ackAt(group)).toBe(groupCursor)
    await secondDevice.setOffline(false)
    await a2.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(a2.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 30000 })
    await exact(a2, direct)
    const directAfter = await confirmed(a2, userA2, direct)
    let groupAfter
    if (matrix) {
      await select(a2, group); await exact(a2, group)
      groupAfter = await confirmed(a2, userA2, group)
    }
    disconnectRounds.push({ round, directBefore: originalCursor, directAfter,
      directMessages: 125, groupBefore: groupCursor, groupAfter, groupMessages: matrix ? 125 : 0, passed: true })
    console.log(`Disconnect catch-up round ${round}/${rounds} passed`)
  }
  say('Actual receiver network outage; 125 messages paginated back with exact SQL/IndexedDB IDs and independent ACK')
  for (const [label, page] of [['A1', a1], ['A2', a2], ['B', b]]) {
    const stats = await page.evaluate(() => window.round6Persistence)
    persistence.push({ label, ...stats })
    expect(stats.writes).toBeGreaterThan(0)
    expect(stats.maxPendingPerConversation).toBeLessThanOrEqual(1)
  }

  const oldBackend = execFileSync('docker', [...compose, 'ps', '-q', 'backend'], { encoding: 'utf8', windowsHide: true }).trim()
  await composeAction('up', '-d', '--no-deps', '--force-recreate', '--wait', '--wait-timeout', '120', 'backend')
  const newBackend = execFileSync('docker', [...compose, 'ps', '-q', 'backend'], { encoding: 'utf8', windowsHide: true }).trim()
  expect(newBackend).not.toBe(oldBackend)
  await ready()
  await a2.reload(); await select(a2, direct); await exact(a2, direct)
  expect((await (await api(secondDevice, 'auth/me')).json()).loginId).toBe(userA2.loginId)
  await rawConnect(b, contexts[1]); await sendRaw(b, direct, 1, 'After backend recreation')
  await exact(a2, direct); await confirmed(a2, userA2, direct)
  observations.push({ backendContainerChanged: true, oldBackend, newBackend })
  say('Backend container recreated; Nginx resolves the replacement, original login/cache retained, new message delivered')

  const beforeRestart = digest()
  const progressBefore = sql(`SELECT generation,ack_seq FROM device_sync_generations WHERE user_id=${userA2.id}
    AND device_id='${userA2.deviceId}' AND login_id='${userA2.loginId}' AND conversation_id=${direct} AND active=TRUE`)
  await composeAction('stop', '--timeout', '30')
  await composeAction('up', '-d', '--no-build', '--wait', '--wait-timeout', '240')
  await ready()
  expect(digest()).toBe(beforeRestart)
  expect(sql(`SELECT generation,ack_seq FROM device_sync_generations WHERE user_id=${userA2.id}
    AND device_id='${userA2.deviceId}' AND login_id='${userA2.loginId}' AND conversation_id=${direct} AND active=TRUE`)).toBe(progressBefore)
  await a2.reload(); await select(a2, direct); await exact(a2, direct)
  await rawConnect(b, contexts[1]); await sendRaw(b, direct, 1, 'After full stack restart')
  await exact(a2, direct); await confirmed(a2, userA2, direct)
  await expect.poll(() => sql(`SELECT COUNT(*) FROM outbox_events e JOIN messages m ON m.id=e.message_id
    WHERE m.conversation_id IN (${direct},${group}) AND (e.status<>'PUBLISHED' OR NOT EXISTS
      (SELECT 1 FROM mq_consumption_attempts c WHERE c.event_id=e.id AND c.status='RETURN_SUCCESS'))`),
  { timeout: 60000 }).toBe('0')
  say('All stack services stopped and restarted without deleting volumes; message digests and device progress unchanged; sending and MQ resume')
  await a2.screenshot({ path: path.join(evidence, 'desktop.png'), fullPage: true })
  await a2.setViewportSize({ width: 390, height: 844 })
  expect(await a2.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await a2.screenshot({ path: path.join(evidence, 'mobile.png'), fullPage: true })
  expect(pageErrors).toEqual([])
  passed = true
} catch (error) {
  if (b) {
    try { observations.push({ rawSocket: await b.evaluate(() => ({
      state: window.round5Socket?.readyState, events: window.round7RawEvents || [],
    })) }) } catch {}
  }
  // A very long message list can make a full-page failure screenshot stall teardown.
  await a2?.screenshot({ path: path.join(evidence, 'failure.png'), fullPage: false, timeout: 15000 }).catch(() => {})
  observations.push({ error: error.stack })
  throw error
} finally {
  let cleanupPassed = true, originalDataPreserved = false
  try {
    await browser?.close()
    // The fixture owns only these user IDs and their newly created conversations.
    if (ids.length) {
      const all = ids.join(',')
      const conversations = sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN (${all})`).split('\n').filter(Boolean)
      for (const id of conversations) {
        expect(sql(`SELECT COUNT(*) FROM conversation_members WHERE conversation_id=${id} AND user_id NOT IN (${all})`)).toBe('0')
        sql(`DELETE FROM messages WHERE conversation_id=${id}; DELETE FROM conversation_members WHERE conversation_id=${id}; DELETE FROM conversations WHERE id=${id}`)
      }
      sql(`DELETE FROM friendships WHERE user_id IN (${all}) OR friend_id IN (${all});
        DELETE FROM friend_requests WHERE from_user_id IN (${all}) OR to_user_id IN (${all});
        DELETE FROM websocket_tickets WHERE user_id IN (${all}); DELETE FROM login_sessions WHERE user_id IN (${all});
        DELETE FROM users WHERE id IN (${all})`)
    }
    originalDataPreserved = originalDigest ? digest() === originalDigest : false
  } catch (error) {
    cleanupPassed = false
    observations.push({ cleanupError: error.stack })
  }
  await mkdir(evidence, { recursive: true })
  const matrixComplete = !matrix || (duplicateRounds.length === rounds && disconnectRounds.length === rounds)
  const result = { passed: passed && cleanupPassed && originalDataPreserved && matrixComplete, checkedAt: new Date().toISOString(), steps, observations,
    matrix, roundsRequested: rounds, duplicateRounds, disconnectRounds, matrixComplete,
    cleanupPassed, pageErrors, networkErrors, persistence, originalDataPreserved, originalDevelopmentDatabaseUsed: false, benchmark: false }
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
  if (!result.passed) process.exitCode = 1
  console.log(JSON.stringify(result, null, 2))
}
