import { chromium, expect } from '@playwright/test'
import { javaExe, evidenceDirectory } from './runtime.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile, open } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const root = path.resolve(frontend, '..'), evidence = evidenceDirectory
const env = { ...process.env, SPRING_PROFILES_ACTIVE: 'local' }
for (const line of (await readFile(path.join(root, '.tools', 'database.env'), 'utf8')).split(/\r?\n/)) {
  const match = /^([A-Z_]+)=(.+)$/.exec(line)
  if (match) env[match[1]] = match[2]
}
const compose = ['compose', '--env-file', path.join(root, '.tools', 'database.env'), '-f', path.join(root, 'deploy', 'compose.yaml')]
const base = 'http://127.0.0.1:5173', suffix = Date.now().toString()
const names = [`f4a_a_${suffix}`, `f4a_b_${suffix}`, `f4a_c_${suffix}`]
const headers = { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' }
const steps = [], pageErrors = [], ids = [], applied = []
let backend, vite, browser, log, a, legacySnapshot, legacyId, dropApply = true, lostResponse
function sql(query) {
  return execFileSync('docker', [...compose, 'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names --raw -e "$1"', 'sh', query],
    { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim()
}
async function ready(url) {
  await expect.poll(async () => { try { return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok } catch { return false } }, { timeout: 45000 }).toBe(true)
}
async function stop(child) {
  if (child && child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill(); await done }
}
function startBackend() {
  return spawn(javaExe, ['-jar', path.join(root, 'backend', 'target', 'chat-backend-0.0.1-SNAPSHOT.jar')],
    { cwd: root, env, stdio: ['ignore', log.fd, log.fd], windowsHide: true })
}
async function login(page, name) {
  await page.goto(base)
  await page.getByLabel('账号', { exact: true }).fill(name)
  await page.getByLabel('密码', { exact: true }).fill('ChatDemo!2026')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
}
const api = (context, url, method = 'GET', data) => context.request.fetch(`${base}/api/${url}`, { method, data, headers })
async function contacts(page) { await page.getByRole('button', { name: '好友', exact: true }).click(); await expect(page.getByRole('heading', { name: '好友与申请' })).toBeVisible() }
async function search(page, name) {
  await page.getByLabel('搜索账号', { exact: true }).fill(name)
  await page.getByRole('button', { name: '搜索用户', exact: true }).click()
  await expect(page.locator(`[data-search-user="${name}"]`)).toBeVisible()
}
const friend = (page, name) => page.locator(`[data-friend-user="${name}"]`)
const requestRow = (page, id) => page.locator(`[data-request-id="${id}"]`)
async function refresh(page) {
  await expect(page.getByRole('button', { name: '刷新好友与申请' })).toBeEnabled()
  await page.getByRole('button', { name: '刷新好友与申请' }).click()
  await expect(page.getByRole('button', { name: '刷新好友与申请' })).toBeEnabled()
}
function legacyDigest() { return createHash('sha256').update(sql(`SELECT id,conversation_id,seq,sender_id,client_message_id,HEX(content) FROM messages WHERE conversation_id=${legacyId} ORDER BY seq`)).digest('hex') }
try {
  for (const url of ['http://127.0.0.1:8080/api/health', base]) {
    let active = false; try { await fetch(url); active = true } catch {}
    if (active) throw new Error('请先执行 scripts/stop.ps1 停止项目开发服务')
  }
  legacyId = sql("SELECT c.id FROM conversations c JOIN conversation_members ma ON ma.conversation_id=c.id JOIN users a ON a.id=ma.user_id AND a.username='alice' JOIN conversation_members mb ON mb.conversation_id=c.id JOIN users b ON b.id=mb.user_id AND b.username='bob' WHERE c.type='DIRECT'")
  expect(legacyId).toMatch(/^\d+$/)
  legacySnapshot = legacyDigest()
  const legacySeq = sql(`SELECT last_seq FROM conversations WHERE id=${legacyId}`)
  await mkdir(evidence, { recursive: true })
  log = await open(path.join(root, '.tools', 'stage4a-browser-backend.log'), 'w')
  backend = startBackend()
  vite = spawn(process.execPath, [path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js')], { cwd: frontend, env, stdio: 'ignore', windowsHide: true })
  await Promise.all([ready('http://127.0.0.1:8080/api/health'), ready(base)])
  await expect.poll(() => sql("SELECT COUNT(*) FROM users WHERE username IN ('alice','bob','carol','dave')"), { timeout: 10000 }).toBe('4')
  expect(legacyDigest()).toBe(legacySnapshot)
  expect(sql(`SELECT last_seq FROM conversations WHERE id=${legacyId}`)).toBe(legacySeq)
  expect(sql("SELECT COUNT(*) FROM friendships f JOIN users a ON a.id=f.user_id JOIN users b ON b.id=f.friend_id WHERE (a.username='alice' AND b.username='bob') OR (a.username='bob' AND b.username='alice')")).toBe('2')
  steps.push('V3/初始化后 alice-bob 原会话 ID、序号及全部消息摘要不变；双向好友关系存在，carol/dave 账号可用')
  for (const [index, name] of names.entries()) {
    sql(`INSERT INTO users(username,password_hash,nickname) SELECT '${name}',password_hash,'好友验收${['甲','乙','丙'][index]}' FROM users WHERE username='alice'`)
    ids.push(sql(`SELECT id FROM users WHERE username='${name}'`))
  }
  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const contexts = await Promise.all([0,1,2].map(() => browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })))
  const pages = await Promise.all(contexts.map(context => context.newPage()))
  a = pages[0]; const b = pages[1], c = pages[2]
  for (const page of pages) page.on('pageerror', err => pageErrors.push(err.message))
  const anonymous = await browser.newContext()
  for (const url of ['friends', 'friend-requests', 'users/search?q=alice']) expect((await api(anonymous, url)).status()).toBe(401)
  await Promise.all(pages.map((page, i) => login(page, names[i])))
  await Promise.all(pages.map(contacts))
  await a.route(/\/api\/friend-requests$/, async route => {
    if (route.request().method() !== 'POST') return route.continue()
    applied.push(route.request().postDataJSON())
    if (!dropApply) return route.continue()
    dropApply = false
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    lostResponse = await response.json()
    await route.abort('failed')
  })
  await search(a, names[1])
  await a.locator(`[data-search-user="${names[1]}"]`).getByRole('button', { name: '申请好友' }).click()
  await expect(a.getByRole('button', { name: '原编号重试申请' })).toBeVisible()
  await expect(a.getByText('申请结果未确认，请使用原编号重试申请', { exact: true })).toBeVisible()
  expect(sql(`SELECT COUNT(*) FROM friend_requests WHERE from_user_id=${ids[0]} AND to_user_id=${ids[1]}`)).toBe('1')
  await a.reload(); await contacts(a)
  await a.getByRole('button', { name: '原编号重试申请' }).click()
  await expect(a.getByRole('button', { name: '原编号重试申请' })).toHaveCount(0)
  expect(applied[1]).toEqual(applied[0])
  expect(sql(`SELECT COUNT(*) FROM friend_requests WHERE from_user_id=${ids[0]} AND to_user_id=${ids[1]}`)).toBe('1')
  steps.push('真实申请提交后丢弃 HTTP 响应，页面提示结果未知；刷新后原编号重试，数据库仍一条申请')

  expect((await api(contexts[0], 'friend-requests', 'POST', { targetUserId: ids[0], clientRequestId: crypto.randomUUID() })).status()).toBe(400)
  expect((await api(contexts[0], 'friend-requests', 'POST', { targetUserId: ids[1], clientRequestId: crypto.randomUUID() })).status()).toBe(409)
  expect((await api(contexts[1], 'friend-requests', 'POST', { targetUserId: ids[0], clientRequestId: crypto.randomUUID() })).status()).toBe(409)
  expect((await api(contexts[2], `friend-requests/${lostResponse.id}/accept`, 'POST')).status()).toBe(404)
  expect((await api(contexts[0], `friend-requests/${lostResponse.id}/reject`, 'POST')).status()).toBe(404)
  expect((await api(contexts[0], `friends/${ids[1]}/conversation`, 'POST')).status()).toBe(403)
  const outsiderRequests = await (await api(contexts[2], 'friend-requests')).json()
  expect(outsiderRequests).toEqual([])
  await refresh(b)
  await requestRow(b, lostResponse.id).getByRole('button', { name: '拒绝', exact: true }).click()
  await expect(requestRow(b, lostResponse.id)).toContainText('已拒绝')
  const oldRetry = await api(contexts[0], 'friend-requests', 'POST', applied[0])
  expect((await oldRetry.json()).status).toBe('REJECTED')
  expect(sql(`SELECT COUNT(*) FROM friend_requests WHERE from_user_id=${ids[0]}`)).toBe('1')
  expect((await api(contexts[1], `friend-requests/${lostResponse.id}/accept`, 'POST')).status()).toBe(409)
  await search(a, names[1])
  await a.locator(`[data-search-user="${names[1]}"]`).getByRole('button', { name: '申请好友' }).click()
  await expect.poll(() => sql(`SELECT COUNT(*) FROM friend_requests WHERE from_user_id=${ids[0]}`)).toBe('2')
  const acceptedRequest = sql(`SELECT id FROM friend_requests WHERE from_user_id=${ids[0]} AND status='PENDING'`)
  expect(acceptedRequest).not.toBe(lostResponse.id)
  await refresh(b)
  await requestRow(b, acceptedRequest).getByRole('button', { name: '接受', exact: true }).click()
  await expect(friend(b, names[0])).toBeVisible()
  await expect(friend(a, names[1])).toBeVisible({ timeout: 10000 })
  expect((await api(contexts[1], `friend-requests/${acceptedRequest}/accept`, 'POST')).status()).toBe(200)
  expect(sql(`SELECT COUNT(*) FROM friendships WHERE user_id IN (${ids[0]},${ids[1]}) AND friend_id IN (${ids[0]},${ids[1]})`)).toBe('2')
  await b.screenshot({ path: path.join(evidence, 'stage4a-friends.png'), fullPage: true })
  steps.push('自加/重复/反向申请、替别人处理、非好友建会话均拒绝；拒绝后新编号重新申请成功，旧操作不能改变新申请；接受后双方列表自动更新，重复接受仅两条双向关系')

  await friend(a, names[1]).getByRole('button', { name: '发消息' }).click()
  await friend(b, names[0]).getByRole('button', { name: '发消息' }).click()
  await expect(a.getByText('实时在线', { exact: true })).toBeVisible()
  await expect(b.getByText('实时在线', { exact: true })).toBeVisible()
  const openedA = await (await api(contexts[0], `friends/${ids[1]}/conversation`, 'POST')).json()
  const openedB = await (await api(contexts[1], `friends/${ids[0]}/conversation`, 'POST')).json()
  expect(openedA.id).toBe(openedB.id)
  const convAB = openedA.id
  expect(sql(`SELECT COUNT(*) FROM conversations WHERE direct_pair_key='${[...ids.slice(0,2)].sort((x,y)=>Number(x)-Number(y)).join(':')}'`)).toBe('1')
  const messageAB = `好友验收${suffix}：接受后开始单聊`
  await a.getByLabel('输入消息').fill(messageAB)
  await a.getByRole('button', { name: '发送', exact: true }).click()
  await expect(b.getByText(messageAB, { exact: true })).toBeVisible()
  await expect(a.locator('.message-row').filter({ hasText: messageAB }).getByText('已保存', { exact: true })).toBeVisible()
  const responseAB = `好友验收${suffix}：我实时收到了`
  await b.getByLabel('输入消息').fill(responseAB)
  await b.getByRole('button', { name: '发送', exact: true }).click()
  await expect(a.getByText(responseAB, { exact: true })).toBeVisible()
  expect((await api(contexts[2], `conversations/${convAB}/messages`)).status()).toBe(404)
  expect((await api(contexts[2], `friends/${ids[1]}/conversation`, 'POST')).status()).toBe(403)
  await b.reload()
  await expect(b.getByText(messageAB, { exact: true })).toBeVisible()
  steps.push('双方从好友打开同一会话，重复打开仍同一 ID/两名成员；真实双向消息保存并实时接收，刷新保留；第三人历史 404')

  await contacts(a); await search(a, names[2])
  await a.locator(`[data-search-user="${names[2]}"]`).getByRole('button', { name: '申请好友' }).click()
  await expect.poll(() => sql(`SELECT COUNT(*) FROM friend_requests WHERE from_user_id=${ids[0]} AND to_user_id=${ids[2]} AND status='PENDING'`)).toBe('1')
  const pendingC = sql(`SELECT id FROM friend_requests WHERE from_user_id=${ids[0]} AND to_user_id=${ids[2]} AND status='PENDING'`)
  await refresh(c)
  await requestRow(c, pendingC).getByRole('button', { name: '接受', exact: true }).click()
  await expect(friend(a, names[2])).toBeVisible({ timeout: 10000 })
  await friend(a, names[1]).getByRole('button', { name: '发消息' }).click()
  await a.getByLabel('输入消息').fill('给乙的独立草稿')
  // 把创建第二个会话前的真实列表响应延迟到创建之后，不能让新会话消失。
  let releaseList, announceList, announceListDone
  const listGate = new Promise(resolve => { releaseList = resolve })
  const listStarted = new Promise(resolve => { announceList = resolve })
  const listDone = new Promise(resolve => { announceListDone = resolve })
  await a.route('**/api/conversations', async route => {
    const response = await route.fetch(); announceList(); await listGate
    await route.fulfill({ response }); announceListDone()
  }, { times: 1 })
  await contacts(a); await listStarted
  await friend(a, names[2]).getByRole('button', { name: '发消息' }).click()
  await expect(a.getByRole('heading', { name: '好友验收丙', exact: true })).toBeVisible()
  releaseList(); await listDone
  await expect(a.locator('.conversation-item')).toHaveCount(2)
  await expect(a.getByText(messageAB, { exact: true })).toHaveCount(0)
  await a.getByLabel('输入消息').fill('给丙的独立草稿')
  const openAC = await api(contexts[0], `friends/${ids[2]}/conversation`, 'POST')
  expect(openAC.status()).toBe(200)
  const convAC = (await openAC.json()).id
  await a.locator('.conversation-item').filter({ hasText: names[1] }).click()
  await expect(a.getByLabel('输入消息')).toHaveValue('给乙的独立草稿')
  await a.locator('.conversation-item').filter({ hasText: names[2] }).click()
  await expect(a.getByLabel('输入消息')).toHaveValue('给丙的独立草稿')
  // 延迟旧会话 HTTP 响应，再切到另一个会话，旧响应不能覆盖当前记录或草稿。
  let releaseHistory, announceHistory
  const gate = new Promise(resolve => { releaseHistory = resolve })
  const started = new Promise(resolve => { announceHistory = resolve })
  // 第 5 阶段切回已缓存会话时请求 sync，不再重新下载最新历史。
  await a.route(`**/api/conversations/${convAB}/sync?*`, async route => {
    const response = await route.fetch(); announceHistory(); await gate; await route.fulfill({ response })
  }, { times: 1 })
  await a.locator('.conversation-item').filter({ hasText: names[1] }).click()
  await Promise.race([started, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('没有捕获到会话补齐请求')), 10000); timer.unref() })])
  await a.locator('.conversation-item').filter({ hasText: names[2] }).click()
  releaseHistory()
  await expect(a.getByRole('heading', { name: '好友验收丙', exact: true })).toBeVisible()
  await expect(a.getByLabel('输入消息')).toHaveValue('给丙的独立草稿')
  await expect(a.getByText(messageAB, { exact: true })).toHaveCount(0)
  const inactive = `好友验收${suffix}：乙在另一会话发来的消息`
  await b.getByLabel('输入消息').fill(inactive)
  await b.getByRole('button', { name: '发送', exact: true }).click()
  await expect(b.getByText(inactive, { exact: true })).toBeVisible()
  await expect(a.getByText(inactive, { exact: true })).toHaveCount(0)
  await a.locator('.conversation-item').filter({ hasText: names[1] }).click()
  await expect(a.getByText(inactive, { exact: true })).toBeVisible()
  await a.reload()
  await expect(a.getByLabel('输入消息')).toHaveValue('给乙的独立草稿')
  await a.locator('.conversation-item').filter({ hasText: names[2] }).click()
  await expect(a.getByLabel('输入消息')).toHaveValue('给丙的独立草稿')
  steps.push('两个好友会话切换：各自历史/草稿隔离并可刷新恢复；实际延迟旧列表/历史响应不会覆盖新会话；非当前会话消息不串屏，切回后从数据库取得')

  await stop(backend); backend = startBackend(); await ready('http://127.0.0.1:8080/api/health')
  // 故意让初始会话列表晚于用户点击好友：后台默认选择不能夺走导航。
  let releaseInitial, announceInitial
  const initialGate=new Promise(resolve=>{releaseInitial=resolve})
  const initialStarted=new Promise(resolve=>{announceInitial=resolve})
  await a.route('**/api/conversations',async route=>{
    const response=await route.fetch();announceInitial();await initialGate;await route.fulfill({response})
  },{times:1})
  await a.reload(); await initialStarted; await contacts(a);releaseInitial()
  await expect(a.locator('.cache-banner')).toContainText('已从 IndexedDB 恢复 2 个会话')
  await expect(a.locator('.sync-banner')).toContainText('消息已补齐',{timeout:20000})
  await expect(a.getByRole('heading',{name:'好友与申请'})).toBeVisible()
  await expect(friend(a, names[1])).toBeVisible()
  await expect(friend(a, names[2])).toBeVisible()
  expect((await (await api(contexts[0], `friends/${ids[1]}/conversation`, 'POST')).json()).id).toBe(convAB)
  expect((await (await api(contexts[0], `friends/${ids[2]}/conversation`, 'POST')).json()).id).toBe(convAC)
  expect(legacyDigest()).toBe(legacySnapshot)
  await a.setViewportSize({ width: 390, height: 844 })
  expect(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(a.getByLabel('搜索账号')).toBeVisible()
  await a.screenshot({ path: path.join(evidence, 'stage4a-mobile.png'), fullPage: true })
  expect(pageErrors).toEqual([])
  steps.push('Java 重启后好友/申请/唯一会话持久化；实际延迟初始化后仍保留用户选择的好友面板；alice-bob 原消息摘要不变；390px 好友页无横向溢出，页面异常 0')
  await writeFile(path.join(evidence, 'stage4a-result.json'), JSON.stringify({ passed: true, checkedAt: new Date().toISOString(), browser: browser.version(), steps, legacyConversationId: legacyId, legacyMessageDigestUnchanged: true, pageErrors }, null, 2))
  console.log(JSON.stringify({ passed: true, steps }, null, 2))
} catch (err) {
  await a?.screenshot({ path: path.join(root, '.tools', 'stage4a-failure.png'), fullPage: true }).catch(() => {})
  console.log(JSON.stringify({ steps, pageErrors }, null, 2)); throw err
} finally {
  await browser?.close(); await Promise.all([stop(backend), stop(vite)]); await log?.close()
  if (ids.length) {
    const users = ids.join(',')
    const convs = sql(`SELECT DISTINCT conversation_id FROM conversation_members WHERE user_id IN (${users})`).split('\n').filter(Boolean)
    for (const conv of convs) sql(`DELETE FROM messages WHERE conversation_id=${conv}; DELETE FROM conversation_members WHERE conversation_id=${conv}; DELETE FROM conversations WHERE id=${conv}`)
    sql(`DELETE FROM friendships WHERE user_id IN (${users}) OR friend_id IN (${users}); DELETE FROM friend_requests WHERE from_user_id IN (${users}) OR to_user_id IN (${users}); DELETE FROM websocket_tickets WHERE user_id IN (${users}); DELETE FROM login_sessions WHERE user_id IN (${users}); DELETE FROM users WHERE id IN (${users})`)
  }
}
