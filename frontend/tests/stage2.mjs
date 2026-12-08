import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, open } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import http from 'node:http'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const root = path.resolve(frontend, '..')
const evidence = evidenceDirectory
const env = { ...process.env, SPRING_PROFILES_ACTIVE: 'local' }
for (const line of (await readFile(path.join(root, '.tools', 'database.env'), 'utf8')).split(/\r?\n/)) {
  const match = /^([A-Z_]+)=(.+)$/.exec(line)
  if (match) env[match[1]] = match[2]
}
const java = javaExe
const jar = path.join(root, 'backend', 'target', 'chat-backend-0.0.1-SNAPSHOT.jar')
const composeArgs = ['compose', '--env-file', path.join(root, '.tools', 'database.env'), '-f', path.join(root, 'deploy', 'compose.yaml')]
const outsiderName = `stage2_c_${Date.now()}`
const tag = `验收${Date.now()}`
let backend, vite, browser, backendLog
let outsiderId
const steps = [], pageErrors = []
const networkErrors = []
let diagnosticPage
const headers = { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' }

function query(sql) {
  return execFileSync('docker', [...composeArgs, 'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names --raw -e "$1"', 'sh', sql],
  { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim()
}
async function ready(url) {
  await expect.poll(async () => {
    try { return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok } catch { return false }
  }, { timeout: 45000 }).toBe(true)
}
async function stop(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit'); child.kill(); await exited
  }
}
function startBackend() {
  return spawn(java, ['-jar', jar], { cwd: root, env, stdio: ['ignore', backendLog.fd, backendLog.fd], windowsHide: true })
}
async function login(page, username) {
  await page.goto('http://127.0.0.1:5173')
  await page.getByLabel('账号', { exact: true }).fill(username)
  await page.getByLabel('密码', { exact: true }).fill('ChatDemo!2026')
  await page.getByRole('button', { name: '登录', exact: true }).click()
}
async function ticket(context) {
  const response = await context.request.post('http://127.0.0.1:5173/api/ws-tickets', { headers })
  expect(response.status()).toBe(200)
  return (await response.json()).ticket
}
async function rawConnect(page, ticketValue = '') {
  return page.evaluate(ticket => new Promise(resolve => {
    const ws = new WebSocket('ws://127.0.0.1:5173/ws')
    const state = { ws, frames: [], connected: false }
    window.rawChat = state
    const timer = setTimeout(() => resolve('TIMEOUT'), 5000)
    ws.onopen = () => ws.send(`CONNECT\naccept-version:1.2\nhost:localhost\nheart-beat:0,0\nx-chat-ticket:${ticket}\n\n\0`)
    ws.onmessage = event => {
      const frame = String(event.data)
      state.frames.push(frame)
      if (frame.startsWith('CONNECTED')) { state.connected = true; clearTimeout(timer); resolve('CONNECTED') }
      if (frame.startsWith('ERROR')) { clearTimeout(timer); resolve('ERROR') }
    }
    ws.onerror = () => { clearTimeout(timer); resolve('REJECTED') }
  }), ticketValue)
}
async function frame(page, command, destination, body, id = 's1') {
  await page.evaluate(({ command, destination, body, id }) => {
    const ws = window.rawChat.ws
    const value = body === undefined ? '' : JSON.stringify(body)
    ws.send(`${command}\ndestination:${destination}\nid:${id}\ncontent-type:application/json\n\n${value}\0`)
  }, { command, destination, body, id })
}
async function hasFrame(page, text) {
  return page.evaluate(text => window.rawChat.frames.some(frame => frame.includes(text)), text)
}
async function closeRaw(page) { await page.evaluate(() => window.rawChat?.ws.close()) }
async function rejectForeignOrigin() {
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port: 8081, path: '/ws', headers: {
      Origin: 'http://foreign.test', Connection: 'Upgrade', Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': Buffer.from('0123456789abcdef').toString('base64'),
    } }, response => { response.resume(); resolve(response.statusCode) })
    request.on('upgrade', (_response, socket) => { socket.destroy(); resolve(101) })
    request.on('error', reject)
    request.setTimeout(5000, () => request.destroy(new Error('Origin check timeout')))
    request.end()
  })
}

try {
  for (const url of ['http://127.0.0.1:8080/api/health', 'http://127.0.0.1:5173']) {
    let active = false
    try { await fetch(url); active = true } catch {}
    if (active) throw new Error('请先停止项目开发服务，再运行 stage2 验收')
  }
  await mkdir(evidence, { recursive: true })
  backendLog = await open(path.join(root, '.tools', 'stage2-browser-backend.log'), 'w')
  backend = startBackend()
  vite = spawn(process.execPath, [path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js')], { cwd: frontend, env, stdio: 'ignore', windowsHide: true })
  await Promise.all([ready('http://127.0.0.1:8080/api/health'), ready('http://127.0.0.1:5173')])
  const demoConversationSql = "SELECT c.id FROM conversations c JOIN conversation_members ma ON ma.conversation_id=c.id JOIN users a ON a.id=ma.user_id AND a.username='alice' JOIN conversation_members mb ON mb.conversation_id=c.id JOIN users b ON b.id=mb.user_id AND b.username='bob' WHERE c.type='DIRECT'"
  await expect.poll(() => query(demoConversationSql), { timeout: 10000 }).toMatch(/^\d+$/)
  const conversationId = query(demoConversationSql)
  query(`INSERT INTO users(username,password_hash,nickname) SELECT '${outsiderName}',password_hash,'权限验收非成员' FROM users WHERE username='alice'`)
  outsiderId = query(`SELECT id FROM users WHERE username='${outsiderName}'`)

  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const contextA = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  const contextB = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN' })
  const contextC = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN' })
  const anonymous = await browser.newContext()
  const a = await contextA.newPage(), b = await contextB.newPage(), c = await contextC.newPage(), unauth = await anonymous.newPage()
  diagnosticPage = a
  for (const page of [a, b, c, unauth]) page.on('pageerror', error => pageErrors.push(error.message))
  for (const page of [a, b]) {
    page.on('requestfailed', req => networkErrors.push({ path: new URL(req.url()).pathname, error: req.failure()?.errorText }))
    page.on('console', msg => { if (msg.type() === 'error') networkErrors.push({ console: msg.text().slice(0, 250) }) })
  }

  await unauth.goto('http://127.0.0.1:5173')
  await expect(unauth.getByRole('heading', { name: '登录你的账号' })).toBeVisible()
  expect((await anonymous.request.get('http://127.0.0.1:5173/api/conversations')).status()).toBe(401)
  expect((await anonymous.request.get(`http://127.0.0.1:5173/api/conversations/${conversationId}/messages`)).status()).toBe(401)
  expect((await anonymous.request.post('http://127.0.0.1:5173/api/ws-tickets', { headers })).status()).toBe(401)
  expect(await rawConnect(unauth)).toBe('ERROR')
  await closeRaw(unauth)
  expect(await rejectForeignOrigin()).toBe(403)
  const foreignOrigin = await anonymous.newPage()
  await foreignOrigin.route('http://foreign.test/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Origin check</p>' }))
  await foreignOrigin.goto('http://foreign.test')
  expect(await rawConnect(foreignOrigin)).toBe('REJECTED')
  await foreignOrigin.close()
  steps.push('未登录用户看不到聊天；会话、历史、票据接口 401；无票据 CONNECT 拒绝；非允许 Origin 的握手返回 403')

  await Promise.all([login(a, 'alice'), login(b, 'bob'), login(c, outsiderName)])
  await expect(a.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect(b.getByText('实时在线', { exact: true })).toBeVisible()
  await expect(a.getByRole('heading', { name: '小博', exact: true })).toBeVisible()
  await expect(b.getByRole('heading', { name: '小艾', exact: true })).toBeVisible()
  await expect(c.getByRole('heading', { name: '还没有可用会话' })).toBeVisible()

  const first = `${tag}：小博你好，第一条实时消息`
  const second = `${tag}：小艾你好，已经收到`
  await a.getByLabel('输入消息').fill(first)
  await a.getByRole('button', { name: '发送', exact: true }).click()
  await expect(a.getByText(first, { exact: true })).toBeVisible()
  await expect(b.getByText(first, { exact: true })).toBeVisible()
  await expect(a.getByLabel('输入消息')).toHaveValue('')
  await b.getByLabel('输入消息').fill(second)
  await b.getByRole('button', { name: '发送', exact: true }).click()
  await expect(a.getByText(second, { exact: true })).toBeVisible()
  await expect(b.getByText(second, { exact: true })).toBeVisible()
  const prefixHex = Buffer.from(tag).toString('hex')
  const messageSql = `SELECT id,conversation_id,seq,sender_id,content FROM messages WHERE content LIKE CONCAT(CONVERT(0x${prefixHex} USING utf8mb4),'%') ORDER BY seq`
  const snapshot = query(messageSql)
  expect(snapshot.split('\n')).toHaveLength(2)
  await a.screenshot({ path: path.join(evidence, 'stage2-alice.png'), fullPage: true })
  await b.screenshot({ path: path.join(evidence, 'stage2-bob.png'), fullPage: true })
  steps.push('alice、bob 使用隔离 Cookie 的 Edge 会话双向实时收发，无需刷新，真实 MySQL 保存两条消息')

  await Promise.all([a.reload(), b.reload()])
  await expect(a.getByText(second, { exact: true })).toBeVisible()
  await expect(b.getByText(first, { exact: true })).toBeVisible()
  steps.push('刷新两个页面后仍能从 MySQL 加载原消息与顺序')

  const otherList = await contextC.request.get('http://127.0.0.1:5173/api/conversations')
  expect(await otherList.json()).toEqual([])
  expect((await contextC.request.get(`http://127.0.0.1:5173/api/conversations/${conversationId}/messages`)).status()).toBe(404)
  const rawC = await contextC.newPage()
  await rawC.goto('http://127.0.0.1:5173/health')
  expect(await rawConnect(rawC, await ticket(contextC))).toBe('CONNECTED')
  await frame(rawC, 'SUBSCRIBE', '/user/queue/errors', undefined, 'err')
  await frame(rawC, 'SEND', '/app/chat/send', { conversationId, clientMessageId: crypto.randomUUID(), content: '不应保存的越权消息' })
  await expect.poll(() => hasFrame(rawC, 'CONVERSATION_NOT_FOUND')).toBe(true)
  const forbiddenTextHex = Buffer.from('不应保存的越权消息').toString('hex')
  expect(query(`SELECT COUNT(*) FROM messages WHERE content=CONVERT(0x${forbiddenTextHex} USING utf8mb4)`)).toBe('0')
  await closeRaw(rawC)
  expect(await rawConnect(rawC, await ticket(contextC))).toBe('CONNECTED')
  await frame(rawC, 'SUBSCRIBE', '/user/alice/queue/messages', undefined, 'spoof-user')
  await expect.poll(() => hasFrame(rawC, 'ERROR')).toBe(true)
  await closeRaw(rawC)
  expect(await rawConnect(rawC, await ticket(contextC))).toBe('CONNECTED')
  await frame(rawC, 'SUBSCRIBE', '/queue/messages', undefined, 'forbidden')
  await expect.poll(() => hasFrame(rawC, 'ERROR')).toBe(true)
  await closeRaw(rawC)
  steps.push('第三账号列表为空；篡改会话 ID 查询 404；越权发送不落库；公共队列和伪造其他用户名订阅均拒绝')

  const rawA = await contextA.newPage()
  await rawA.goto('http://127.0.0.1:5173/health')
  const onceTicket = await ticket(contextA)
  expect(await rawConnect(rawA, onceTicket)).toBe('CONNECTED')
  await frame(rawA, 'SUBSCRIBE', '/user/queue/messages', undefined, 'msg')
  await frame(rawA, 'SUBSCRIBE', '/user/queue/receipts', undefined, 'receipt')
  const clientMessageId = crypto.randomUUID()
  const content = `${tag}：相同请求重试只保存一次`
  const request = { conversationId, clientMessageId, content, senderId: '999999' }
  await frame(rawA, 'SEND', '/app/chat/send', request)
  await expect.poll(() => hasFrame(rawA, clientMessageId)).toBe(true)
  await frame(rawA, 'SEND', '/app/chat/send', request)
  await expect.poll(() => query(`SELECT COUNT(*) FROM messages WHERE client_message_id='${clientMessageId}'`)).toBe('1')
  const actualSender = query(`SELECT u.username FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.client_message_id='${clientMessageId}'`)
  expect(actualSender).toBe('alice')
  await closeRaw(rawA)
  expect(await rawConnect(rawA, onceTicket)).toBe('ERROR')
  await closeRaw(rawA)
  steps.push('重复 clientMessageId 只保存一行；伪造 senderId 无效，发送人仍为 alice；连接票据只能使用一次')

  await stop(backend)
  backend = startBackend()
  await ready('http://127.0.0.1:8080/api/health')
  await Promise.all([a.reload(), b.reload()])
  await expect(a.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect(b.getByText(content, { exact: true })).toBeVisible()
  expect(query(messageSql).split('\n').slice(0, 2).join('\n')).toBe(snapshot)
  steps.push('重启 Java 后，账号登录态和聊天记录保留，实时连接可重新建立')

  expect(await rawConnect(rawA, await ticket(contextA))).toBe('CONNECTED')
  await frame(rawA, 'SUBSCRIBE', '/user/queue/messages', undefined, 'revoked')
  await a.getByRole('button', { name: '退出登录', exact: true }).click()
  await expect(a.getByRole('heading', { name: '登录你的账号' })).toBeVisible()
  const afterLogout = `${tag}：退出后的旧连接不应收到此消息`
  await b.getByLabel('输入消息').fill(afterLogout)
  await b.getByRole('button', { name: '发送', exact: true }).click()
  await expect(b.getByText(afterLogout, { exact: true })).toBeVisible()
  await new Promise(resolve => setTimeout(resolve, 700))
  expect(await hasFrame(rawA, afterLogout)).toBe(false)
  const revokedId = crypto.randomUUID()
  // 设备撤销现在主动关闭旧传输；关闭和协议拒绝都必须阻止旧连接保存消息。
  if (await rawA.evaluate(() => window.rawChat.ws.readyState) === 1) {
    await frame(rawA, 'SEND', '/app/chat/send', { conversationId, clientMessageId: revokedId, content: '退出后越权发送' })
    await expect.poll(() => rawA.evaluate(() => window.rawChat.ws.readyState >= 2 || window.rawChat.frames.some(f => f.includes('ERROR')))).toBe(true)
  } else expect(await rawA.evaluate(() => window.rawChat.ws.readyState)).toBeGreaterThanOrEqual(2)
  expect(query(`SELECT COUNT(*) FROM messages WHERE client_message_id='${revokedId}'`)).toBe('0')
  await closeRaw(rawA)
  await login(a, 'alice')
  await expect(a.getByText('实时在线', { exact: true })).toBeVisible()
  steps.push('退出后保留的旧 WebSocket 无法收取新消息或继续发送；重新登录后可继续聊天')

  await a.setViewportSize({ width: 390, height: 844 })
  expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(a.getByLabel('输入消息')).toBeVisible()
  await expect(a.getByRole('button', { name: '发送', exact: true })).toBeInViewport()
  await a.screenshot({ path: path.join(evidence, 'stage2-mobile.png'), fullPage: true })
  expect(pageErrors).toEqual([])
  steps.push('390 像素视口聊天可操作，无横向溢出；页面未捕获异常 0')
  await writeFile(path.join(evidence, 'stage2-result.json'), JSON.stringify({ passed: true, checkedAt: new Date().toISOString(), browser: browser.version(), steps, pageErrors }, null, 2))
  console.log(JSON.stringify({ passed: true, steps }, null, 2))
} catch (error) {
  await diagnosticPage?.screenshot({ path: path.join(root, '.tools', 'stage2-failure.png'), fullPage: true }).catch(() => {})
  console.log(JSON.stringify({ networkErrors, steps, pageErrors }, null, 2))
  throw error
} finally {
  await browser?.close()
  await Promise.all([stop(backend), stop(vite)])
  await backendLog?.close()
  if (outsiderId) query(`DELETE FROM websocket_tickets WHERE user_id=${outsiderId}; DELETE FROM login_sessions WHERE user_id=${outsiderId}; DELETE FROM users WHERE id=${outsiderId}`)
}
