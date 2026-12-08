import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, open } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { coldMessageCache } from './cache-reset.mjs'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const root = path.resolve(frontend, '..')
const evidence = evidenceDirectory
const env = { ...process.env, SPRING_PROFILES_ACTIVE: 'local' }
for (const line of (await readFile(path.join(root, '.tools', 'database.env'), 'utf8')).split(/\r?\n/)) {
  const match = /^([A-Z_]+)=(.+)$/.exec(line)
  if (match) env[match[1]] = match[2]
}
const composeArgs = ['compose', '--env-file', path.join(root, '.tools', 'database.env'), '-f', path.join(root, 'deploy', 'compose.yaml')]
const java = javaExe
const jar = path.join(root, 'backend', 'target', 'chat-backend-0.0.1-SNAPSHOT.jar')
const tag = `验收stage3-${Date.now()}`
const base = 'http://127.0.0.1:5173'
const steps = [], pageErrors = [], requests = [], received = [], dropped = [], scrollChecks = []
let backend, vite, browser, log, a, serverRoute, clientRoute
let mode = 'normal', lostId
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
  return spawn(java, ['-jar', jar], { cwd: root, env, stdio: ['ignore', log.fd, log.fd], windowsHide: true })
}
async function login(page, username) {
  await page.goto(base)
  await page.getByLabel('账号', { exact: true }).fill(username)
  await page.getByLabel('密码', { exact: true }).fill('ChatDemo!2026')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 20000 })
}
function sendFrame(request) {
  const body = JSON.stringify(request)
  return `SEND\ndestination:/app/chat/send\ncontent-type:application/json\ncontent-length:${Buffer.byteLength(body)}\n\n${body}\0`
}
const row = id => a.locator(`[data-client-id="${id}"]`)
const count = id => query(`SELECT COUNT(*) FROM messages WHERE client_message_id='${id}'`)
async function sendUI(content) {
  const before = requests.length
  await a.getByLabel('输入消息').fill(content)
  await a.getByRole('button', { name: '发送', exact: true }).click()
  await expect.poll(() => requests.length).toBeGreaterThan(before)
  return requests.at(-1)
}
async function saved(id) {
  await expect(row(id).locator('[data-send-state="saved"]')).toBeVisible()
  await expect(row(id)).toHaveCount(1)
}
try {
  for (const url of ['http://127.0.0.1:8080/api/health', base]) {
    let active = false
    try { await fetch(url); active = true } catch {}
    if (active) throw new Error('请先运行 scripts/stop.ps1 停止开发服务，再运行 stage3 验收')
  }
  await mkdir(evidence, { recursive: true })
  log = await open(path.join(root, '.tools', 'stage3-browser-backend.log'), 'w')
  backend = startBackend()
  vite = spawn(process.execPath, [path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js')], { cwd: frontend, env, stdio: 'ignore', windowsHide: true })
  await Promise.all([ready('http://127.0.0.1:8080/api/health'), ready(base)])
  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const contextA = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  const contextB = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  a = await contextA.newPage()
  const b = await contextB.newPage()
  for (const page of [a, b]) page.on('pageerror', error => pageErrors.push(error.message))
  // 第 5 阶段会自动查库找回保存结果；本项专门验收人工原编号重试，因此同时阻断补齐。
  await a.route(/\/api\/conversations\/\d+\/sync\?/, route => mode === 'lose-confirmation' || mode === 'receipt-only'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: '验收：暂时阻断补齐以检查发送确认' }) })
    : route.continue())
  // 连接真实 Java 服务，只丢弃指定方向的帧；不伪造“保存成功”。
  await a.routeWebSocket('**/ws', ws => {
    const server = ws.connectToServer()
    clientRoute = ws; serverRoute = server
    ws.onMessage(raw => {
      const text = raw.toString()
      if (text.startsWith('SEND\n') && text.includes('destination:/app/chat/send\n')) {
        const request = JSON.parse(text.slice(text.indexOf('\n\n') + 2).replace(/\0$/, ''))
        requests.push(request)
        if (mode === 'drop-request') return
        if (mode === 'lose-confirmation') lostId = request.clientMessageId
        if (mode === 'invalid') { server.send(sendFrame({ ...request, content: '中'.repeat(2001) })); return }
      }
      server.send(raw)
    })
    server.onMessage(raw => {
      const text = raw.toString()
      received.push(text)
      if (mode === 'lose-confirmation' && lostId && text.includes(lostId) && text.startsWith('MESSAGE')) {
        dropped.push(text); return
      }
      if (mode === 'receipt-only' && text.includes('"senderId"')) return
      ws.send(raw)
    })
  })
  await Promise.all([login(a, 'alice'), login(b, 'bob')])
  await expect(a.locator('.sync-banner')).toHaveAttribute('data-sync-state', 'idle')
  const conversationId = (await (await contextA.request.get(`${base}/api/conversations`)).json())[0].id

  mode = 'lose-confirmation'
  const lost = await sendUI(`${tag}：数据库成功但发送者确认全部丢失`)
  await expect(row(lost.clientMessageId).getByText('发送中', { exact: true })).toBeVisible()
  await expect(b.getByText(lost.content, { exact: true })).toBeVisible()
  await expect.poll(() => count(lost.clientMessageId)).toBe('1')
  const original = query(`SELECT id,seq FROM messages WHERE client_message_id='${lost.clientMessageId}'`)
  await expect(row(lost.clientMessageId).getByText('结果未知', { exact: true })).toBeVisible({ timeout: 11000 })
  expect(dropped.length).toBeGreaterThanOrEqual(2)
  await expect(row(lost.clientMessageId).getByRole('button', { name: '原编号重试' })).toBeInViewport()
  await a.screenshot({ path: path.join(evidence, 'stage3-unknown.png'), fullPage: true })
  const nextDraft = '这是一条尚未发送的新草稿，不应被旧确认清空'
  await a.getByLabel('输入消息').fill(nextDraft)
  mode = 'normal'
  await row(lost.clientMessageId).getByRole('button', { name: '原编号重试' }).click()
  await saved(lost.clientMessageId)
  expect(requests.at(-1)).toEqual(lost)
  expect(count(lost.clientMessageId)).toBe('1')
  expect(query(`SELECT id,seq FROM messages WHERE client_message_id='${lost.clientMessageId}'`)).toBe(original)
  await expect(a.getByLabel('输入消息')).toHaveValue(nextDraft)
  steps.push('真实提交后丢弃发送者消息回显及 SAVED 确认：8 秒后结果未知；原编号重试返回原 id/seq，数据库一行，新草稿不被旧确认清空')

  mode = 'receipt-only'
  const receiptOnly = await sendUI(`${tag}：仅 SAVED 确认到达也应显示已保存`)
  await saved(receiptOnly.clientMessageId)
  expect(count(receiptOnly.clientMessageId)).toBe('1')
  mode = 'normal'
  steps.push('阻断完整消息回显但放行真实 SAVED：页面仍能按请求编号确认已保存')

  mode = 'drop-request'
  const absent = await sendUI(`${tag}：请求在到达 Java 前丢失`)
  await expect(row(absent.clientMessageId).getByText('结果未知', { exact: true })).toBeVisible({ timeout: 11000 })
  expect(count(absent.clientMessageId)).toBe('0')
  await a.getByLabel('输入消息').fill('刷新也要保留的草稿')
  mode = 'normal'
  await a.reload()
  await expect(a.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect(row(absent.clientMessageId).getByText('结果未知', { exact: true })).toBeVisible()
  await expect(a.getByLabel('输入消息')).toHaveValue('刷新也要保留的草稿')
  await row(absent.clientMessageId).getByRole('button', { name: '原编号重试' }).click()
  await saved(absent.clientMessageId)
  expect(requests.at(-1)).toEqual(absent)
  expect(count(absent.clientMessageId)).toBe('1')
  steps.push('真实请求帧被丢弃：数据库零行但页面同样结果未知；刷新保留消息、编号和草稿；恢复后原编号重试保存一条')

  mode = 'drop-request'
  const interrupted = await sendUI(`${tag}：连接中断的在途消息`)
  await expect(row(interrupted.clientMessageId).getByText('发送中', { exact: true })).toBeVisible()
  await stop(backend)
  await expect(a.locator('.chat-heading p')).not.toHaveAttribute('data-state', 'connected')
  await expect(row(interrupted.clientMessageId).getByText('结果未知', { exact: true })).toBeVisible()
  const offlineText = `${tag}：离线时点击发送保留在页面`
  await a.getByLabel('输入消息').fill(offlineText)
  await a.getByRole('button', { name: '发送', exact: true }).click()
  const offlineRow = a.locator('.message-row').filter({ has: a.getByText(offlineText, { exact: true }) })
  await expect(offlineRow.getByText('发送失败', { exact: true })).toBeVisible()
  const offlineId = await offlineRow.getAttribute('data-client-id')
  expect(count(offlineId)).toBe('0')
  await expect(offlineRow.getByRole('button', { name: '原编号重试' })).toBeDisabled()
  mode = 'normal'; backend = startBackend()
  await ready('http://127.0.0.1:8080/api/health')
  await expect(a.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 25000 })
  await row(interrupted.clientMessageId).getByRole('button', { name: '原编号重试' }).click()
  await saved(interrupted.clientMessageId)
  await row(offlineId).getByRole('button', { name: '原编号重试' }).click()
  await saved(offlineId)
  expect(count(interrupted.clientMessageId)).toBe('1'); expect(count(offlineId)).toBe('1')
  steps.push('实际停止 Java 造成断线：在途消息转未知，离线发送显示失败并保留；Java 恢复后两条均可原编号重试')

  mode = 'invalid'
  const invalid = await sendUI(`${tag}：协议中的超长内容应拒绝`)
  await expect(row(invalid.clientMessageId).getByText('发送失败', { exact: true })).toBeVisible()
  expect(count(invalid.clientMessageId)).toBe('0')
  await row(invalid.clientMessageId).getByRole('button', { name: '编辑为新消息' }).click()
  await expect(a.getByLabel('输入消息')).toHaveValue(invalid.content)
  await a.getByLabel('输入消息').fill('')
  mode = 'normal'
  const beforeConflict = received.length
  serverRoute.send(sendFrame({ ...lost, content: '同一编号更换内容必须拒绝' }))
  await expect.poll(() => received.slice(beforeConflict).some(frame => frame.includes('CLIENT_MESSAGE_ID_CONFLICT') && frame.includes(lost.clientMessageId))).toBe(true)
  expect(count(lost.clientMessageId)).toBe('1')
  expect(query(`SELECT id,seq FROM messages WHERE client_message_id='${lost.clientMessageId}'`)).toBe(original)
  steps.push('真实 Java 拒绝超长内容，页面按编号显示发送失败；复用已保存编号更换内容返回 CLIENT_MESSAGE_ID_CONFLICT，原记录不变')

  const fixtureIds = []
  for (let index = 1; index <= 125; index++) {
    const id = crypto.randomUUID(); fixtureIds.push(id)
    serverRoute.send(sendFrame({ conversationId, clientMessageId: id, content: `${tag}：历史第${index}条` }))
  }
  const fixtureSql = fixtureIds.map(id => `'${id}'`).join(',')
  await expect.poll(() => query(`SELECT COUNT(*) FROM messages WHERE client_message_id IN (${fixtureSql})`), { timeout: 20000 }).toBe('125')
  // 第6B阶段刷新会保留已有范围；这里显式建立冷缓存，继续验证多页历史。
  await coldMessageCache(a, base)
  await expect(a.getByText('实时在线', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect(a.locator('[data-message-id]')).toHaveCount(50)
  const dbIds = query(`SELECT id FROM messages WHERE conversation_id=${conversationId} ORDER BY seq`).split('\n')
  // 演示历史跨阶段保留，页数由实际SQL行数决定，不能用固定30页限制历史增长。
  const expectedPages = Math.ceil(dbIds.length / 50)
  let pages = 1
  // HTTP 故障时不推进游标，不丢掉已加载内容。
  await a.route('**/api/conversations/*/messages?*beforeSeq*', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: '历史故障验收：请重试' }) }), { times: 1 })
  await a.getByRole('button', { name: '加载更早消息', exact: true }).click()
  await expect(a.getByText('历史故障验收：请重试', { exact: true })).toBeVisible()
  await expect(a.locator('[data-message-id]')).toHaveCount(50)
  while (await a.getByRole('button', { name: '加载更早消息', exact: true }).count()) {
    await a.locator('.message-list').evaluate(list => { list.scrollTop = 0 })
    const snapshot = await a.locator('[data-message-id]').first().evaluate(row => ({ id: row.dataset.messageId, top: row.getBoundingClientRect().top }))
    const oldCount = await a.locator('[data-message-id]').count()
    await a.getByRole('button', { name: '加载更早消息', exact: true }).click()
    await expect.poll(() => a.locator('[data-message-id]').count()).toBeGreaterThan(oldCount)
    await expect(a.getByRole('button', { name: '正在加载…', exact: true })).toHaveCount(0)
    const newTop = await a.locator(`[data-message-id="${snapshot.id}"]`).evaluate(row => row.getBoundingClientRect().top)
    const delta = Math.abs(newTop - snapshot.top)
    scrollChecks.push({ page: pages + 1, delta })
    expect(delta).toBeLessThanOrEqual(3)
    pages++
    if (pages > expectedPages) throw new Error(`历史分页超过数据库对应的${expectedPages}页`)
  }
  expect(pages).toBeGreaterThanOrEqual(3)
  expect(pages).toBe(expectedPages)
  const actualIds = await a.locator('[data-message-id]').evaluateAll(rows => rows.map(row => row.dataset.messageId))
  expect(actualIds).toEqual(dbIds)
  expect(new Set(actualIds).size).toBe(dbIds.length)
  const overlap = await a.locator('[data-message-id]').evaluateAll(rows => rows.slice(1).some((row, i) => row.getBoundingClientRect().top < rows[i].getBoundingClientRect().bottom))
  expect(overlap).toBe(false)
  const scrollBefore = await a.locator('.message-list').evaluate(list => list.scrollTop)
  const incoming = `${tag}：阅读旧消息时的新消息`
  await b.getByLabel('输入消息').fill(incoming)
  await b.getByRole('button', { name: '发送', exact: true }).click()
  await expect(a.getByText(incoming, { exact: true })).toHaveCount(1)
  expect(Math.abs(await a.locator('.message-list').evaluate(list => list.scrollTop) - scrollBefore)).toBeLessThanOrEqual(3)
  await a.getByRole('button', { name: '回到最新消息', exact: true }).click()
  await expect(a.getByText(incoming, { exact: true })).toBeInViewport()
  await a.screenshot({ path: path.join(evidence, 'stage3-saved.png'), fullPage: true })
  steps.push(`真实发送 125 条分页样本，${pages} 页全量 ID 与数据库逐项一致，无重复无遗漏；历史请求 503 后原游标重试；各页锚点偏移≤3px；新消息不打断旧消息阅读`)
  await a.setViewportSize({ width: 390, height: 844 })
  if (await a.getByRole('button', { name: '回到最新消息', exact: true }).count()) await a.getByRole('button', { name: '回到最新消息', exact: true }).click()
  expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(a.getByRole('button', { name: '发送', exact: true })).toBeInViewport()
  await a.screenshot({ path: path.join(evidence, 'stage3-mobile.png'), fullPage: true })
  expect(pageErrors).toEqual([])
  steps.push('390 像素视口可操作、发送按钮可见、页面未捕获异常 0')
  await writeFile(path.join(evidence, 'stage3-result.json'), JSON.stringify({ passed: true, checkedAt: new Date().toISOString(), browser: browser.version(), tag, steps, droppedConfirmationFrames: dropped.length, scrollChecks, pageErrors }, null, 2))
  console.log(JSON.stringify({ passed: true, steps, scrollChecks }, null, 2))
} catch (error) {
  await a?.screenshot({ path: path.join(root, '.tools', 'stage3-failure.png'), fullPage: true }).catch(() => {})
  console.log(JSON.stringify({ steps, pageErrors, mode, requestCount: requests.length, dropped: dropped.length }, null, 2))
  throw error
} finally {
  await browser?.close()
  await Promise.all([stop(backend), stop(vite)])
  await log?.close()
}
